import QtQuick
import Quickshell
import Quickshell.Wayland
import ".."

// Isolated proof shell for MirrorPage. Kept out of Island.qml/IslandWindow.qml
// so the live shell never loads this. Drive with tests/MirrorProof.sh.
ShellRoot {
  id: root

  readonly property string mode: String(Quickshell.env("PROOF_MODE") || "live")
  property bool unavailableLogged: false
  property bool busyLogged: false
  property int step: 0
  property double stepAt: 0
  property int baseFrames: 0

  PanelWindow {
    id: win
    anchors.top: true
    anchors.left: true
    implicitWidth: 640
    implicitHeight: 400
    exclusionMode: ExclusionMode.Ignore
    visible: true
    color: "#000000"
    WlrLayershell.layer: WlrLayer.Overlay
    WlrLayershell.namespace: "island-u9-mirror-proof"

    MirrorPage {
      id: page
      x: 24
      y: 24
      width: 592
      height: 336
      active: false
      fullscreen: false
      onCloseRequested: {
        console.log("PROOF closeRequested")
        page.active = false
      }
    }
  }

  Component.onCompleted: {
    console.log("PROOF boot mode=" + root.mode + " phase=" + page.phase + " hasCapture=" + page.hasCapture + " active=" + page.active)
  }

  Connections {
    target: page
    function onPhaseChanged() {
      console.log("PROOF phase=" + page.phase + " title=" + page.title + " hint=" + page.hint + " hasCapture=" + page.hasCapture + " deviceId=" + page.deviceId + " frames=" + page.frameCount)
    }
  }

  Timer {
    id: enterTimer
    interval: 700
    repeat: false
    running: true
    onTriggered: {
      page.active = true
      console.log("PROOF entered active=" + page.active)
    }
  }

  Timer {
    id: quitTimer
    interval: 2200
    repeat: false
    running: false
    onTriggered: {
      console.log("PROOF DONE")
      Qt.quit()
    }
  }

  Timer {
    id: decide
    interval: 100
    repeat: true
    running: true
    onTriggered: root.tick()
  }

  function tick() {
    if (root.mode === "busy") {
      if (!root.busyLogged && (page.phase === "busy" || page.phase === "permission" || page.phase === "error")) {
        root.busyLogged = true
        console.log("PROOF BUSY_RESULT phase=" + page.phase + " title=" + page.title + " hint=" + page.hint + " hasCapture=" + page.hasCapture + " frames=" + page.frameCount)
        quitTimer.restart()
      }
      return
    }
    if (root.mode !== "live") {
      if (page.phase === "unavailable" && !root.unavailableLogged) {
        root.unavailableLogged = true
        console.log("PROOF UNAVAILABLE phase=" + page.phase + " title=" + page.title + " hint=" + page.hint + " hasCapture=" + page.hasCapture + " frames=" + page.frameCount + " deviceId=" + page.deviceId)
        quitTimer.restart()
      }
      return
    }
    var now = Date.now()
    if (root.step === 0) {
      if (page.phase === "live" && page.frameCount >= 20) {
        root.stepAt = now
        console.log("PROOF LIVE frames=" + page.frameCount + " size=" + page.videoWidth + "x" + page.videoHeight + " device=" + page.deviceId + " input=" + page.selectedInputId + " name=" + page.deviceName)
        root.step = 1
      }
    } else if (root.step === 1) {
      if (now - root.stepAt > 900) {
        root.baseFrames = page.frameCount
        page.mirror = false
        root.stepAt = now
        console.log("PROOF MIRROR_OFF frames=" + page.frameCount + " device=" + page.deviceId + " input=" + page.selectedInputId + " mirror=" + page.mirror)
        root.step = 2
      }
    } else if (root.step === 2) {
      if (page.frameCount >= root.baseFrames + 10 && now - root.stepAt > 1800) {
        root.baseFrames = page.frameCount
        page.mirror = true
        root.stepAt = now
        console.log("PROOF MIRROR_ON frames=" + page.frameCount + " device=" + page.deviceId + " input=" + page.selectedInputId + " mirror=" + page.mirror)
        root.step = 3
      }
    } else if (root.step === 3) {
      if (page.frameCount >= root.baseFrames + 10 && now - root.stepAt > 1200) {
        page.active = false
        root.stepAt = now
        console.log("PROOF CLOSED phase=" + page.phase + " hasCapture=" + page.hasCapture + " frames=" + page.frameCount)
        root.step = 4
      }
    } else if (root.step === 4) {
      if (now - root.stepAt > 3500) {
        page.active = true
        root.stepAt = now
        console.log("PROOF REOPEN")
        root.step = 5
      }
    } else if (root.step === 5) {
      if (page.phase === "live" && page.frameCount >= 15 && now - root.stepAt > 600) {
        console.log("PROOF REOPEN_LIVE frames=" + page.frameCount + " size=" + page.videoWidth + "x" + page.videoHeight + " device=" + page.deviceId)
        page.fullscreen = true
        root.stepAt = now
        console.log("PROOF FULLSCREEN phase=" + page.phase + " hasCapture=" + page.hasCapture)
        root.step = 6
      }
    } else if (root.step === 6) {
      if (now - root.stepAt > 1800) {
        console.log("PROOF FULLSCREEN_CHECK phase=" + page.phase + " hasCapture=" + page.hasCapture + " frames=" + page.frameCount + " title=" + page.title)
        page.fullscreen = false
        root.stepAt = now
        console.log("PROOF FULLSCREEN_OFF")
        root.step = 7
      }
    } else if (root.step === 7) {
      if (page.phase === "live" && page.frameCount >= 10) {
        console.log("PROOF FULLSCREEN_RESUME frames=" + page.frameCount + " device=" + page.deviceId)
        page.visible = false
        root.stepAt = now
        console.log("PROOF HIDDEN phase=" + page.phase + " hasCapture=" + page.hasCapture)
        root.step = 8
      }
    } else if (root.step === 8) {
      if (now - root.stepAt > 1800) {
        console.log("PROOF HIDDEN_CHECK phase=" + page.phase + " hasCapture=" + page.hasCapture + " frames=" + page.frameCount)
        page.visible = true
        root.stepAt = now
        console.log("PROOF SHOWN phase=" + page.phase)
        root.step = 9
      }
    } else if (root.step === 9) {
      if (page.phase === "live" && page.frameCount >= 10) {
        console.log("PROOF SHOWN_RESUME frames=" + page.frameCount + " device=" + page.deviceId)
        page.active = false
        root.stepAt = now
        console.log("PROOF CLOSE2 phase=" + page.phase + " hasCapture=" + page.hasCapture)
        root.step = 10
      }
    } else if (root.step === 10) {
      if (now - root.stepAt > 900) {
        console.log("PROOF DONE")
        Qt.quit()
      }
    }
  }
}
