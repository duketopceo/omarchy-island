// Pure removable-drive logic for the Island. ES5, no Qt types.
//
// The helper bin/island-disks turns lsblk output into snapshots shaped like:
//   { ok, source: "lsblk", error, devices: [Drive] }
// A Drive is one physical removable disk. Partitions never become their own
// drive row: a disk with three partitions is still one row.
//
// parseSnapshot() fails closed on malformed input and recomputes mounted state
// from the real absolute mount points in the snapshot. A stale `mounted: true`
// with no mount point is treated as unmounted.
//
// step() tracks inserted, removed, mounted and unmounted edges. The first good
// snapshot is only a baseline. An error snapshot never removes known drives.
//
// argv() validates device paths before building udisksctl argument arrays. No
// action ever adds --force. ejectPlan() refuses swap and returns unmount steps
// followed by power-off; ejectReady() allows power-off only after every
// unmount step succeeded.

var PRIORITY = 25
var SOURCE = "lsblk"

function _cp(code) {
  var c = code - 0x10000
  return String.fromCharCode(0xD800 + (c >> 10), 0xDC00 + (c & 0x3FF))
}
var GLYPHS = {
  usb: _cp(0xF0553),     // nf-md-usb
  drive: _cp(0xF02CA)    // nf-md-harddisk
}

// A kernel block-device path under /dev, with no subdirectory, whitespace,
// shell metacharacters or traversal. /dev/disk/by-* symlinks are rejected so
// actions always name the device node the snapshot reported.
function isDevicePath(path) {
  if (typeof path !== "string") return false
  return /^\/dev\/[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(path)
}

function _text(value) {
  if (typeof value !== "string") return ""
  var s = value.replace(/\u0000/g, "").trim()
  return s
}

function _number(value) {
  var n = typeof value === "number" ? value : Number(value)
  return typeof n === "number" && isFinite(n) && n >= 0 ? n : 0
}

function _flag(value) {
  return value === true || value === 1 || value === "1" || value === "true"
}

function _validMountPath(path) {
  if (typeof path !== "string" || path === "") return false
  if (path.charAt(0) !== "/") return false
  if (path.indexOf("\u0000") >= 0) return false
  return true
}

// Real mount points from list/singular fields. [SWAP] is not a filesystem
// mount path; it marks swap instead.
function _mountInfo(raw) {
  var mounts = []
  var swap = raw && raw.swap === true
  var seen = {}
  function take(v) {
    if (v === "[SWAP]") { swap = true; return }
    if (!_validMountPath(v)) return
    if (seen[v]) return
    seen[v] = true
    mounts.push(v)
  }
  var r = raw || {}
  if (Array.isArray(r.mountpoints)) {
    for (var i = 0; i < r.mountpoints.length; i++) take(r.mountpoints[i])
  }
  take(r.mountpoint)
  return { mountpoints: mounts, mounted: mounts.length > 0, mountPath: mounts.length > 0 ? mounts[0] : "", swap: swap }
}

function _refresh(raw) {
  var m = _mountInfo(raw)
  raw.mounted = m.mounted
  raw.mountpoints = m.mountpoints
  raw.mountPath = m.mountPath
  raw.swap = m.swap
  return raw
}

function _target(raw, fallbackType) {
  if (!raw || typeof raw !== "object" || !isDevicePath(raw.path)) return null
  var t = {
    path: raw.path,
    name: _text(raw.name) || raw.path.slice(5),
    type: _text(raw.type) || fallbackType || "",
    label: _text(raw.label),
    fstype: _text(raw.fstype),
    uuid: _text(raw.uuid),
    size: _number(raw.size),
    readOnly: _flag(raw.readOnly) || _flag(raw.ro),
    mountpoint: raw.mountpoint,
    mountpoints: raw.mountpoints,
    swap: raw.swap === true
  }
  return _refresh(t)
}

function _drive(raw, index, seen) {
  if (!raw || typeof raw !== "object") return null
  if (raw.removable !== true) return null
  if (!isDevicePath(raw.path)) return null
  if (seen[raw.path]) return null

  var targets = []
  var targetByPath = {}
  var rawTargets = Array.isArray(raw.targets) ? raw.targets : []
  if (rawTargets.length === 0 && Array.isArray(raw.partitions)) rawTargets = raw.partitions
  for (var i = 0; i < rawTargets.length; i++) {
    var src = rawTargets[i]
    if (!src || typeof src !== "object") continue
    var t = _target({
      path: src.path, name: src.name, type: src.type, label: src.label,
      fstype: src.fstype, uuid: src.uuid, size: src.size, readOnly: src.readOnly,
      mountpoint: src.mountpoint, mountpoints: src.mountpoints, swap: src.swap
    })
    if (!t || targetByPath[t.path]) continue
    targets.push(t)
    targetByPath[t.path] = t
  }

  // A whole-disk filesystem has no partition child. Older fixtures may place
  // its mount fields on the drive itself, so synthesize the disk target.
  if (targets.length === 0) {
    var own = _target({
      path: raw.path, name: raw.name, type: raw.type || "disk", label: raw.label,
      fstype: raw.fstype, uuid: raw.uuid, size: raw.size, readOnly: raw.readOnly,
      mountpoint: raw.mountpoint, mountpoints: raw.mountpoints, swap: raw.swap
    })
    if (own) {
      targets.push(own)
      targetByPath[own.path] = own
    }
  }

  var partitions = []
  var rawParts = Array.isArray(raw.partitions) ? raw.partitions : []
  for (var p = 0; p < rawParts.length; p++) {
    var rp = rawParts[p]
    if (!rp || typeof rp !== "object" || !isDevicePath(rp.path)) continue
    var pt = targetByPath[rp.path]
    if (!pt) {
      pt = _target(rp, "part")
      if (pt) targetByPath[pt.path] = pt
    }
    if (pt) partitions.push(pt)
  }
  if (partitions.length === 0) {
    for (var t3 = 0; t3 < targets.length; t3++)
      if (targets[t3].type === "part") partitions.push(targets[t3])
  }

  var allMounts = []
  var mountSeen = {}
  var swap = false
  for (var t2 = 0; t2 < targets.length; t2++) {
    if (targets[t2].swap) swap = true
    for (var m = 0; m < targets[t2].mountpoints.length; m++) {
      var mp = targets[t2].mountpoints[m]
      if (!mountSeen[mp]) {
        mountSeen[mp] = true
        allMounts.push(mp)
      }
    }
  }

  var d = {
    path: raw.path,
    name: _text(raw.name) || raw.path.slice(5),
    label: _text(raw.label),
    model: _text(raw.model),
    vendor: _text(raw.vendor),
    fstype: _text(raw.fstype),
    uuid: _text(raw.uuid),
    size: _number(raw.size),
    transport: _text(raw.transport),
    readOnly: _flag(raw.readOnly),
    removable: true,
    mounted: allMounts.length > 0,
    mountpoints: allMounts,
    mountPath: allMounts.length > 0 ? allMounts[0] : "",
    swap: swap || raw.swap === true,
    partitions: partitions,
    targets: targets
  }
  seen[d.path] = true
  return d
}

function _snapshotError(source, error) {
  return { ok: false, source: _text(source) || SOURCE, devices: [], error: _text(error) || "invalid snapshot" }
}

// Helper JSON (object or text) -> { ok, source, devices, error }.
// ok !== true fails closed and carries the helper's real error. Individual
// non-removable or path-invalid drive rows are dropped.
function parseSnapshot(input) {
  var data = input
  if (typeof data === "string") {
    if (data.trim() === "") return _snapshotError(SOURCE, "empty snapshot")
    try { data = JSON.parse(data) } catch (e) { return _snapshotError(SOURCE, "invalid snapshot JSON") }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return _snapshotError(SOURCE, "invalid snapshot")
  }
  var source = _text(data.source) || SOURCE
  if (data.ok !== true) {
    return _snapshotError(source, _text(data.error) || "disks helper failed")
  }
  if (!Array.isArray(data.devices)) return _snapshotError(source, "snapshot devices is not an array")

  var devices = []
  var seen = {}
  for (var i = 0; i < data.devices.length; i++) {
    var d = _drive(data.devices[i], i, seen)
    if (d) devices.push(d)
  }
  return { ok: true, source: source, devices: devices, error: "" }
}

// Accept a raw snapshot object/text or a live device array.
function _asSnapshot(input) {
  if (Array.isArray(input)) return parseSnapshot({ ok: true, source: SOURCE, devices: input })
  return parseSnapshot(input)
}

function initial() {
  return { seen: false, drives: {} }
}

function _stored(d) {
  return {
    path: d.path,
    name: d.name,
    label: d.label,
    model: d.model,
    mounted: d.mounted,
    mountPath: d.mountPath,
    mountpoints: d.mountpoints.slice()
  }
}

function _sameDrive(prev, d) {
  if (!prev) return false
  if (prev.path !== d.path || prev.name !== d.name || prev.label !== d.label || prev.model !== d.model) return false
  if (prev.mounted !== d.mounted || prev.mountPath !== d.mountPath) return false
  if (prev.mountpoints.length !== d.mountpoints.length) return false
  for (var i = 0; i < prev.mountpoints.length; i++)
    if (prev.mountpoints[i] !== d.mountpoints[i]) return false
  return true
}

// Returns { model, inserted, removed, mounted, unmounted, error }. The first
// successful snapshot is a baseline (no edges). An error snapshot returns the
// old model and no edges. Removed edges carry no mount path, so a stale path is
// never reported as mounted.
function step(model, input) {
  var prev = model && model.drives ? model : initial()
  var parsed = _asSnapshot(input)
  if (!parsed.ok) {
    return { model: prev, inserted: [], removed: [], mounted: [], unmounted: [], error: parsed.error }
  }

  var drives = parsed.devices
  var next = {}
  var inserted = []
  var mountedEdges = []
  var unmountedEdges = []
  var same = prev.seen
  var current = {}

  for (var i = 0; i < drives.length; i++) {
    var d = drives[i]
    current[d.path] = d
    next[d.path] = _stored(d)
    var before = prev.drives[d.path]
    if (prev.seen) {
      if (!before) inserted.push(d)
      else if (before.mounted !== d.mounted) {
        if (d.mounted) mountedEdges.push(d)
        else unmountedEdges.push(d)
      }
    }
    if (same && !_sameDrive(before, d)) same = false
  }

  var removed = []
  if (prev.seen) {
    for (var path in prev.drives) {
      if (!current[path]) {
        var old = prev.drives[path]
        removed.push({ path: old.path, name: old.name, label: old.label, model: old.model })
        same = false
      }
    }
  }
  if (!prev.seen) same = false

  return {
    model: same ? prev : { seen: true, drives: next },
    inserted: inserted,
    removed: removed,
    mounted: mountedEdges,
    unmounted: unmountedEdges,
    error: ""
  }
}

// Snapshot -> live drive rows (empty on an error snapshot).
function devices(input) {
  return _asSnapshot(input).devices
}

function title(drive) {
  if (!drive) return ""
  var parts = [_text(drive.label), _text(drive.model), _text(drive.vendor), _text(drive.name)]
  for (var i = 0; i < parts.length; i++) if (parts[i] !== "") return parts[i]
  return "Removable drive"
}

// The single drive activity while any removable drive is present. It points at
// the System page's drive section; no drive means an inactive placeholder.
function activity(list) {
  var rows = Array.isArray(list) ? list : []
  if (rows.length === 0) {
    return { id: "drives", active: false, priority: PRIORITY, text: "", glyph: "",
             card: "", page: "system", section: "drives" }
  }
  var first = rows[0]
  var label = title(first)
  var text = rows.length === 1 ? "Drive" : rows.length + " drives"
  var state = first.swap ? "swap" : (first.mounted ? "Mounted" : "Unmounted")
  var card = rows.length === 1 ? label + " · " + state : rows.length + " removable drives"
  return {
    id: "drives", active: true, priority: PRIORITY, text: text,
    glyph: GLYPHS.usb, card: card, page: "system", section: "drives",
    count: rows.length, path: first.path, mounted: first.mounted,
    mountPath: first.mountPath
  }
}

var ACTION_COMMANDS = { mount: "mount", unmount: "unmount", eject: "power-off" }

// Validated argv for a state action. Eject uses udisksctl power-off. Returns
// null for an unknown action or an invalid device path. Never adds --force.
function argv(action, path) {
  if (typeof action !== "string" || !ACTION_COMMANDS.hasOwnProperty(action)) return null
  if (!isDevicePath(path)) return null
  return ["udisksctl", ACTION_COMMANDS[action], "-b", path, "--no-user-interaction"]
}

// Normalize a failed udisksctl run into the action result shape the UI reads.
function commandError(action, path, exitCode, stderr, stdout) {
  var err = _text(stderr)
  var out = _text(stdout)
  var message = err !== "" ? err : out
  if (message === "") {
    var cmd = ACTION_COMMANDS[action] || action || "action"
    message = "udisksctl " + cmd + " failed (exit " + String(exitCode) + ")"
  }
  return {
    ok: false, action: action || "", path: isDevicePath(path) ? path : "",
    exitCode: typeof exitCode === "number" ? exitCode : 1, error: message
  }
}

// Eject plan from an authoritative drive row: unmount every mounted target,
// then power off the whole disk. Refuses swap, a missing/invalid disk path and
// non-removable rows. Unmounted targets are skipped; power-off still waits for
// every listed unmount step to succeed (ejectReady).
function ejectPlan(drive) {
  function refuse(msg) { return { ok: false, error: msg, mounted: [], steps: [] } }
  if (!drive || drive.removable !== true) return refuse("not a removable drive")
  if (!isDevicePath(drive.path)) return refuse("invalid device path")
  var targets = Array.isArray(drive.targets) ? drive.targets : []
  var mounted = []
  var seen = {}
  var steps = []
  for (var i = 0; i < targets.length; i++) {
    var t = targets[i]
    if (!t || !isDevicePath(t.path)) return refuse("invalid device path")
    if (t.swap === true) return refuse("cannot eject: swap is active on " + t.path)
    if (t.mounted === true && t.mountpoints && t.mountpoints.length > 0 && !seen[t.path]) {
      seen[t.path] = true
      mounted.push(t.path)
      steps.push({ command: "unmount", path: t.path, argv: argv("unmount", t.path) })
    }
  }
  if (drive.swap === true) return refuse("cannot eject: swap is active")
  if (drive.mounted === true && steps.length === 0)
    return refuse("cannot eject: drive reports a mount point without a target")
  var powerArgv = argv("eject", drive.path)
  if (!powerArgv) return refuse("invalid device path")
  steps.push({ command: "power-off", path: drive.path, argv: powerArgv })
  return { ok: true, error: "", mounted: mounted, steps: steps }
}

// Power-off is allowed only when the plan is valid and every unmount step
// before the final power-off step exited 0.
function ejectReady(plan, results) {
  if (!plan || plan.ok !== true || !Array.isArray(plan.steps) || plan.steps.length === 0) return false
  var beforePower = plan.steps.length - 1
  if (!Array.isArray(results) || results.length < beforePower) return false
  for (var i = 0; i < beforePower; i++) {
    var r = results[i]
    if (!r || r.exitCode !== 0) return false
  }
  return true
}

if (typeof module !== "undefined") module.exports = {
  PRIORITY: PRIORITY, GLYPHS: GLYPHS, SOURCE: SOURCE,
  isDevicePath: isDevicePath, parseSnapshot: parseSnapshot, devices: devices,
  initial: initial, step: step, title: title, activity: activity,
  argv: argv, commandError: commandError, ejectPlan: ejectPlan, ejectReady: ejectReady
}
