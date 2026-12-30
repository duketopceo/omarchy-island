// Pure file-shelf logic for the Island (KTD12). ES5, no Qt types.
//
// The shelf holds references to files dropped on the pill: absolute paths,
// nothing copied. It keeps at most 30, drops each an hour after it was last
// dropped, and never holds a duplicate path. Every function takes `now` (ms
// epoch) and returns a new model.
//
// Model: { items: [{ path, at }] }, oldest first. Presentation order is
// newest first unless the caller asks for reverse order; stored timestamps and
// insertion order never change with presentation.

var MAX_ITEMS = 30
var TTL_MS = 3600 * 1000
var PRIORITY = 10

// nf-md-folder (U+F024B), plane 15, built as a surrogate pair.
var GLYPH = String.fromCharCode(0xDB80, 0xDE4B)

function initial() { return { items: [] } }

// A dropped file:// URI -> its absolute path, or "" when it is not a local
// file. Accepts file:///p and file://localhost/p; any other host, any other
// scheme, a relative path and bad percent-encoding are rejected.
function parseUri(uri) {
  var s = String(uri === null || uri === undefined ? "" : uri).trim()
  var m = /^file:\/\/([^\/]*)(\/.*)$/i.exec(s)
  if (!m) return ""
  if (m[1] !== "" && m[1].toLowerCase() !== "localhost") return ""
  var p
  try { p = decodeURIComponent(m[2]) } catch (e) { return "" }
  if (p.indexOf("\u0000") >= 0) return ""
  while (p.length > 1 && p.charAt(p.length - 1) === "/") p = p.slice(0, -1)
  return p
}

// Absolute local path -> file:// URI, or "" when the path is not absolute or
// cannot be percent-encoded. Each path segment is encoded, slashes kept.
function uriForPath(path) {
  var p = String(path === null || path === undefined ? "" : path)
  if (p === "" || p.charAt(0) !== "/" || p.indexOf("\u0000") >= 0) return ""
  var parts = p.split("/")
  for (var i = 0; i < parts.length; i++) {
    try { parts[i] = encodeURIComponent(parts[i]) } catch (e) { return "" }
  }
  return "file://" + parts.join("/")
}

function _name(path) {
  var i = path.lastIndexOf("/")
  return i < 0 ? path : path.slice(i + 1)
}

function _dir(path) {
  var i = path.lastIndexOf("/")
  return i <= 0 ? "/" : path.slice(0, i)
}

function prune(model, now) {
  var keep = []
  for (var i = 0; i < model.items.length; i++)
    if (now - model.items[i].at < TTL_MS) keep.push(model.items[i])
  return keep.length === model.items.length ? model : { items: keep }
}

// Adds every file URI in `uris`. A path already on the shelf moves to the
// newest slot with a fresh hour. -> { model, accepted, rejected }.
function add(model, uris, now) {
  var items = prune(model, now).items.slice()
  var accepted = 0
  var rejected = 0
  var list = Array.isArray(uris) ? uris : []
  for (var i = 0; i < list.length; i++) {
    var p = parseUri(list[i])
    if (p === "") { rejected++; continue }
    accepted++
    for (var j = 0; j < items.length; j++) {
      if (items[j].path === p) { items.splice(j, 1); break }
    }
    items.push({ path: p, at: now })
    if (items.length > MAX_ITEMS) items.shift()
  }
  return { model: { items: items }, accepted: accepted, rejected: rejected }
}

function remove(model, path) {
  var keep = []
  for (var i = 0; i < model.items.length; i++)
    if (model.items[i].path !== path) keep.push(model.items[i])
  return keep.length === model.items.length ? model : { items: keep }
}

// Removes every path in `paths`. Returns the same model when nothing changes.
function removeMany(model, paths) {
  var drop = {}
  var list = Array.isArray(paths) ? paths : []
  for (var i = 0; i < list.length; i++) {
    if (typeof list[i] === "string") drop[list[i]] = true
  }
  var keep = []
  for (var j = 0; j < model.items.length; j++) {
    if (drop[model.items[j].path] !== true) keep.push(model.items[j])
  }
  return keep.length === model.items.length ? model : { items: keep }
}

// Live items, newest first, as { path, name, dir }. `reverse` returns the
// oldest first instead; the stored model is never reordered.
function rows(model, now, reverse) {
  var items = prune(model, now).items
  var out = []
  if (reverse === true) {
    for (var i = 0; i < items.length; i++)
      out.push({ path: items[i].path, name: _name(items[i].path), dir: _dir(items[i].path) })
  } else {
    for (var j = items.length - 1; j >= 0; j--)
      out.push({ path: items[j].path, name: _name(items[j].path), dir: _dir(items[j].path) })
  }
  return out
}

// Ms until the next item expires, or 0 when the shelf is empty.
function nextExpiryMs(model, now) {
  var best = 0
  for (var i = 0; i < model.items.length; i++) {
    var left = Math.max(1, model.items[i].at + TTL_MS - now)
    if (best === 0 || left < best) best = left
  }
  return best
}

function live(model) { return model.items.length > 0 }

// The card-only "N on shelf" activity; null while the shelf is empty. It
// never takes a pill slot (Activity.js).
function activity(model) {
  var n = model.items.length
  if (n < 1) return null
  return { id: "shelf", active: true, cardOnly: true, priority: PRIORITY,
           text: n + " on shelf", glyph: GLYPH,
           card: n + (n === 1 ? " file" : " files") + " on the shelf" }
}

// ---- selection (pure) ----
// Selection: { selected: [path, ...], anchor: path }. Membership is what
// matters; `selectedPaths` returns targets in the visible row order.

function emptySelection() { return { selected: [], anchor: "" } }

function _rowIndex(rowsList, path) {
  for (var i = 0; i < rowsList.length; i++)
    if (rowsList[i] && rowsList[i].path === path) return i
  return -1
}

function _hasRow(rowsList, path) { return _rowIndex(rowsList, path) >= 0 }

function _orderSelected(selected, rowsList) {
  var out = []
  for (var i = 0; i < rowsList.length; i++) {
    var p = rowsList[i].path
    if (selected.indexOf(p) >= 0 && out.indexOf(p) < 0) out.push(p)
  }
  return out
}

// Drops selected paths that are no longer visible, keeps the rest in visible
// order, and clears an anchor that is gone.
function reconcile(selection, rowsList) {
  var sel = selection && Array.isArray(selection.selected) ? selection.selected : []
  var list = Array.isArray(rowsList) ? rowsList : []
  var selected = _orderSelected(sel, list)
  var anchor = selection && typeof selection.anchor === "string" && _hasRow(list, selection.anchor)
    ? selection.anchor : ""
  if (selected.length === 0) anchor = ""
  return { selected: selected, anchor: anchor }
}

// Click / Shift-click / Ctrl-click on a row. `mods` is { shift, toggle }.
// Shift extends from the anchor in visible order; control toggles one path.
// A plain click selects only the clicked path.
function clickSelection(selection, rowsList, path, mods) {
  var list = Array.isArray(rowsList) ? rowsList : []
  var base = reconcile(selection, list)
  if (!_hasRow(list, path)) return base
  var m = mods || {}
  var shift = m.shift === true
  var toggle = m.toggle === true
  var selected = base.selected.slice()
  var anchor = base.anchor !== "" && _hasRow(list, base.anchor) ? base.anchor : path
  if (shift && base.anchor !== "" && _hasRow(list, base.anchor)) {
    var a = _rowIndex(list, base.anchor)
    var b = _rowIndex(list, path)
    var lo = Math.min(a, b)
    var hi = Math.max(a, b)
    var range = []
    for (var i = lo; i <= hi; i++) range.push(list[i].path)
    if (toggle) {
      for (var j = 0; j < range.length; j++)
        if (selected.indexOf(range[j]) < 0) selected.push(range[j])
    } else {
      selected = range
    }
  } else if (toggle) {
    var idx = selected.indexOf(path)
    if (idx >= 0) selected.splice(idx, 1)
    else selected.push(path)
    anchor = path
  } else {
    selected = [path]
    anchor = path
  }
  var ordered = _orderSelected(selected, list)
  return { selected: ordered, anchor: ordered.length > 0 ? anchor : "" }
}

// Keyboard / toolbar select-all: every visible row, in visible order.
function selectAll(rowsList) {
  var list = Array.isArray(rowsList) ? rowsList : []
  var selected = []
  for (var i = 0; i < list.length; i++) selected.push(list[i].path)
  return { selected: selected, anchor: selected.length > 0 ? selected[0] : "" }
}

// Selected paths in visible row order; paths no longer present are omitted.
function selectedPaths(selection, rowsList) {
  return reconcile(selection, rowsList).selected
}

// ---- drag payload (pure) ----
// Newline-separated text/uri-list and plain-text path fallback for exactly
// the selected visible rows, in visible order. -> { paths, uris, uriList, text }.
function dragPayload(selection, rowsList) {
  var selected = selectedPaths(selection, rowsList)
  var paths = []
  var uris = []
  for (var i = 0; i < selected.length; i++) {
    var u = uriForPath(selected[i])
    if (u === "") continue
    paths.push(selected[i])
    uris.push(u)
  }
  return {
    paths: paths,
    uris: uris,
    uriList: uris.length > 0 ? uris.join("\r\n") + "\r\n" : "",
    text: paths.join("\n")
  }
}

// ---- helper store answer (pure) ----
// Validates the helper's saved/loaded `{"items": [...]}` answer.
// -> { ok, items, error }. Items are oldest first as the helper returns them.
function decodeItems(text) {
  var out = { ok: false, items: [], error: "" }
  var obj
  try { obj = typeof text === "string" ? JSON.parse(text) : text } catch (e) {
    out.error = "Shelf helper returned invalid JSON"
    return out
  }
  if (!obj || typeof obj !== "object" || !Array.isArray(obj.items)) {
    out.error = "Shelf helper returned an invalid model"
    return out
  }
  var items = []
  for (var i = 0; i < obj.items.length; i++) {
    var it = obj.items[i]
    if (!it || typeof it !== "object" || typeof it.path !== "string" ||
        it.path.charAt(0) !== "/" || it.path.indexOf("\u0000") >= 0 ||
        typeof it.at !== "number" || !isFinite(it.at) || it.at < 0 ||
        Math.floor(it.at) !== it.at) {
      out.error = "Shelf helper returned an invalid entry"
      return out
    }
    items.push({ path: it.path, at: it.at })
  }
  out.ok = true
  out.items = items
  return out
}

if (typeof module !== "undefined") module.exports = {
  MAX_ITEMS: MAX_ITEMS, TTL_MS: TTL_MS, GLYPH: GLYPH, initial: initial, parseUri: parseUri,
  uriForPath: uriForPath, prune: prune, add: add, remove: remove, removeMany: removeMany,
  rows: rows, nextExpiryMs: nextExpiryMs, live: live, activity: activity,
  emptySelection: emptySelection, reconcile: reconcile, clickSelection: clickSelection,
  selectAll: selectAll, selectedPaths: selectedPaths, dragPayload: dragPayload,
  decodeItems: decodeItems
}
