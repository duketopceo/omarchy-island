import QtQuick 6.11
import qs.Commons
import "Osd.js" as Osd

// Panel half of the cloned omarchy.osd plugin. The shell loader gives panels a
// reference to this plugin's service (Island.qml); native OSD requests are
// forwarded to its HUD source instead of opening a second surface.
Item {
  id: root

  property var shell: null
  property var manifest: null
  property var service: null
  property bool hasPending: false
  property string pendingPayload: ""

  readonly property bool opened: root.hasPending ||
    !!(root.service && root.service.nativeOsdOpen === true)

  function open(payloadJson) {
    var payload = payloadJson === undefined || payloadJson === null || payloadJson === ""
      ? "{}" : String(payloadJson)
    if (!Osd.parse(payload, Date.now())) return false
    if (!root.service || typeof root.service.showNativeOsd !== "function") {
      root.pendingPayload = payload
      root.hasPending = true
      return true
    }
    return root.service.showNativeOsd(payload) === true
  }

  function close() {
    var hadPending = root.hasPending
    root.hasPending = false
    root.pendingPayload = ""
    if (root.service && typeof root.service.closeNativeOsd === "function") {
      root.service.closeNativeOsd()
      return true
    }
    return hadPending
  }

  function flushPending() {
    if (!root.hasPending || !root.service ||
        typeof root.service.showNativeOsd !== "function") return
    var payload = root.pendingPayload
    root.hasPending = false
    root.pendingPayload = ""
    root.service.showNativeOsd(payload)
  }

  onServiceChanged: root.flushPending()
  Component.onCompleted: root.flushPending()

  ShellIpc {
    target: "osd"
    function show(payloadJson: string): string {
      return root.open(payloadJson) ? "ok" : "invalid payload: " + payloadJson
    }
    function close(): string { root.close(); return "ok" }
    function state(): string { return root.opened ? "open" : "closed" }
    function ping(): string { return "ok" }
  }
}
