// Blip (iMessage) data for the Island Messages page. ES5, no Qt types.
//
// Blip state (~/.local/state/blip/state.json, written by Blip): only
// unreadCounts, groups[chat].name, groups[*].participantNames and mutedChats
// are read. Message text is never read. A one-on-one chat takes its name from
// the participantNames of any group that person is in (Blip stores no other
// names); with none it shows as its handle's last four characters, so phone
// numbers are not drawn whole.

function _obj(v) { return v !== null && typeof v === "object" && !Array.isArray(v) }

// A person's stored name from the groups they share with the owner; "" when
// none is a real name (Blip stores the raw handle for unknown numbers).
function _personName(chat, groups) {
  var keys = [String(chat), "+" + String(chat).replace(/^\+/, "")]
  for (var id in groups) {
    var g = groups[id]
    var names = _obj(g) && _obj(g.participantNames) ? g.participantNames : null
    if (!names) continue
    for (var i = 0; i < keys.length; i++) {
      var n = names[keys[i]]
      if (typeof n !== "string") continue
      n = n.trim()
      if (n !== "" && n !== keys[i] && !/^[+\d\s().-]+$/.test(n) && n.indexOf("@") < 0) return n
    }
  }
  return ""
}

function _label(chat, groups) {
  var g = groups[chat]
  if (_obj(g) && typeof g.name === "string" && g.name) return g.name
  var who = _personName(chat, groups)
  if (who !== "") return who
  return "Chat ending " + String(chat).slice(-4)
}

// Resolve a Blip chat id to its live canonical id. Blip can re-key a chat
// (service move, iCloud re-sync) and keep the old id as an alias; both ids can
// appear in unreadCounts until a fold runs.
function _canonical(chat, aliases) {
  var c = String(chat)
  var seen = {}
  while (_obj(aliases) && typeof aliases[c] === "string" && aliases[c] !== ""
         && aliases[c] !== c && !seen[c]) {
    seen[c] = true
    c = aliases[c]
  }
  return c
}

function _bestLabel(keys, groups) {
  var fallback = ""
  for (var i = 0; i < keys.length; i++) {
    var label = _label(keys[i], groups)
    if (!/^Chat ending /.test(label)) return label
    if (fallback === "") fallback = label
  }
  return fallback
}

// -> { ok, unread, live, rows: [{ label, value, chat, n, badge, ... }] }.
// `unread` is the number of unread conversations, matching Blip's own badge.
// Each row's `n`/badge is its unread message count, also matching Blip.
// Aliased chat ids collapse into one row. Muted chats are listed last and
// count toward neither `unread` nor `live`.
function messages(text) {
  var out = { ok: false, unread: 0, live: false, rows: [] }
  var d
  try { d = JSON.parse(String(text || "")) } catch (e) { return out }
  if (!_obj(d)) return out
  out.ok = true
  var counts = _obj(d.unreadCounts) ? d.unreadCounts : {}
  var groups = _obj(d.groups) ? d.groups : {}
  var muted = Array.isArray(d.mutedChats) ? d.mutedChats : []
  var aliases = _obj(d.chatAliases) ? d.chatAliases : {}
  var byCanon = {}
  var list = []
  for (var chat in counts) {
    var n = Math.floor(Number(counts[chat]))
    if (!isFinite(n) || n <= 0) continue
    var canon = _canonical(chat, aliases)
    var entry = byCanon[canon]
    if (!entry) {
      entry = { canon: canon, raw: [], n: 0, idx: list.length, muted: false }
      byCanon[canon] = entry
      list.push(entry)
    }
    entry.raw.push(chat)
    entry.n += n
    if (muted.indexOf(chat) >= 0 || muted.indexOf(canon) >= 0) entry.muted = true
  }
  for (var j = 0; j < list.length; j++) {
    var row = list[j]
    var isMuted = row.muted || muted.indexOf(row.canon) >= 0
    var keys = [row.canon]
    for (var r = 0; r < row.raw.length; r++) if (row.raw[r] !== row.canon) keys.push(row.raw[r])
    list[j] = { label: _bestLabel(keys, groups), n: row.n, muted: isMuted,
                chat: row.canon, idx: row.idx }
    if (!isMuted) { out.unread += 1; out.live = true }
  }
  list.sort(function (a, b) {
    return (a.muted ? 1 : 0) - (b.muted ? 1 : 0) || b.n - a.n || a.idx - b.idx
  })
  for (var i = 0; i < list.length; i++)
    out.rows.push({ label: list[i].label, value: list[i].n + " unread" + (list[i].muted ? ", muted" : ""),
                    muted: list[i].muted, chat: list[i].chat, n: list[i].n, badge: badgeText(list[i].n),
                    initials: initials(list[i].label) })
  return out
}

// Blip's IPC call that opens one chat, as an argv list (never a shell
// string). Blip's own toast uses the same call with the leading "+" dropped
// and accepts only this character set; anything else, or an id that
// `qs ipc call` could read as a flag, returns [] and the caller opens Blip
// itself instead. Chat ids are handles: they are never logged.
function blipChatArgv(chat, shellRoot) {
  var c = String(chat === null || chat === undefined ? "" : chat).replace(/^\+/, "")
  if (!/^[A-Za-z0-9._@:;$-]{1,256}$/.test(c) || c.charAt(0) === "-") return []
  return ["qs", "-p", String(shellRoot), "ipc", "call", "nixfred.blip", "notified", c]
}

// A badge's text: the count, "99+" past 99, "" for none.
function badgeText(n) {
  var v = Math.floor(Number(n))
  return isFinite(v) && v > 0 ? (v > 99 ? "99+" : String(v)) : ""
}

// Up to two letters for a chat's avatar circle; "" when the chat has no name
// (the page draws a person glyph then, never part of a handle).
function initials(label) {
  var s = String(label === null || label === undefined ? "" : label)
  if (/^Chat ending /.test(s)) return ""
  var words = s.split(/\s+/)
  var out = ""
  for (var i = 0; i < words.length && out.length < 2; i++) {
    var c = words[i].charAt(0)
    if (/[A-Za-z0-9À-ɏ]/.test(c)) out += c.toUpperCase()
  }
  return out
}

if (typeof module !== "undefined") module.exports = {
  messages: messages, blipChatArgv: blipChatArgv, badgeText: badgeText, initials: initials
}
