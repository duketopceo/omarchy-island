import QtQuick 6.11

// Hand-drawn vector glyphs for the DynamicNotch surfaces. Canvas keeps every
// control crisp at any size without depending on a nerd font being installed.
Canvas {
  id: icon
  property var theme: null
  readonly property var t: theme ? theme.popups : defaultTheme.popups
  property string name: "play"
  property color color: icon.t.text
  Theme { id: defaultTheme }
  property real weight: 1.8
  implicitWidth: 24
  implicitHeight: 24
  antialiasing: true

  onNameChanged: requestPaint()
  onColorChanged: requestPaint()
  onWeightChanged: requestPaint()
  onWidthChanged: requestPaint()
  onHeightChanged: requestPaint()
  onPaint: {
    var ctx = getContext("2d")
    ctx.clearRect(0, 0, width, height)
    var s = Math.min(width, height) / 24
    ctx.save()
    ctx.translate((width - 24 * s) / 2, (height - 24 * s) / 2)
    ctx.scale(s, s)
    ctx.fillStyle = String(icon.color)
    ctx.strokeStyle = String(icon.color)
    ctx.lineWidth = weight
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    var n = icon.name
    function rr(x, y, w, h, r) {
      ctx.beginPath()
      ctx.moveTo(x + r, y)
      ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r)
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r)
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y)
      ctx.closePath()
    }
    function tri(a, b, c) {
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath(); ctx.fill()
    }
    if (n === "play") {
      ctx.beginPath(); ctx.moveTo(7.5, 4.8); ctx.lineTo(19.5, 12); ctx.lineTo(7.5, 19.2); ctx.closePath(); ctx.fill()
    } else if (n === "pause") {
      rr(6.2, 5, 4.1, 14, 1.8); ctx.fill()
      rr(13.7, 5, 4.1, 14, 1.8); ctx.fill()
    } else if (n === "prev") {
      tri([11.2, 12], [20.2, 5.2], [20.2, 18.8])
      tri([3.2, 12], [11.2, 5.2], [11.2, 18.8])
    } else if (n === "next") {
      tri([12.8, 12], [3.8, 5.2], [3.8, 18.8])
      tri([20.8, 12], [12.8, 5.2], [12.8, 18.8])
    } else if (n === "stop") {
      rr(5.5, 5.5, 13, 13, 3.4); ctx.fill()
    } else if (n === "close") {
      ctx.beginPath(); ctx.moveTo(6.5, 6.5); ctx.lineTo(17.5, 17.5)
      ctx.moveTo(17.5, 6.5); ctx.lineTo(6.5, 17.5); ctx.stroke()
    } else if (n === "check") {
      ctx.beginPath(); ctx.moveTo(5, 12.5); ctx.lineTo(9.7, 17.1); ctx.lineTo(19, 7.2); ctx.stroke()
    } else if (n === "home") {
      ctx.beginPath(); ctx.moveTo(12, 3.4); ctx.lineTo(21.2, 11.3)
      ctx.lineTo(18.7, 11.3); ctx.lineTo(18.7, 20.2); ctx.lineTo(5.3, 20.2)
      ctx.lineTo(5.3, 11.3); ctx.lineTo(2.8, 11.3); ctx.closePath(); ctx.fill()
    } else if (n === "record") {
      ctx.beginPath(); ctx.arc(12, 12, 5.4, 0, Math.PI * 2); ctx.fill()
    } else if (n === "bolt") {
      ctx.beginPath(); ctx.moveTo(13.4, 2.8); ctx.lineTo(6.4, 13.1)
      ctx.lineTo(11.6, 13.1); ctx.lineTo(10.4, 21.2)
      ctx.lineTo(17.6, 10.7); ctx.lineTo(12.4, 10.7); ctx.closePath(); ctx.fill()
    } else if (n === "calendar") {
      rr(3.5, 5, 17, 15.5, 3); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(3.5, 10); ctx.lineTo(20.5, 10)
      ctx.moveTo(8, 3); ctx.lineTo(8, 6.8); ctx.moveTo(16, 3); ctx.lineTo(16, 6.8); ctx.stroke()
    } else if (n === "headphones") {
      ctx.beginPath(); ctx.arc(12, 13.3, 7.8, Math.PI, 0); ctx.stroke()
      rr(3.6, 13, 3.6, 7, 1.6); ctx.fill()
      rr(16.8, 13, 3.6, 7, 1.6); ctx.fill()
    } else if (n === "timer") {
      ctx.beginPath(); ctx.arc(12, 13.5, 7.4, -Math.PI * 0.52, Math.PI * 1.52); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(9.2, 3.2); ctx.lineTo(14.8, 3.2); ctx.moveTo(12, 3.2); ctx.lineTo(12, 6.2)
      ctx.moveTo(12, 13.5); ctx.lineTo(16.2, 10.8); ctx.stroke()
    } else if (n === "messages") {
      rr(3.2, 4.5, 17.6, 13.2, 3.2); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(8, 17.5); ctx.lineTo(7.1, 21); ctx.lineTo(12.2, 17.5); ctx.stroke()
      ctx.beginPath(); ctx.arc(8, 11.1, 1.1, 0, Math.PI * 2); ctx.arc(12, 11.1, 1.1, 0, Math.PI * 2); ctx.arc(16, 11.1, 1.1, 0, Math.PI * 2); ctx.fill()
    } else if (n === "shelf") {
      rr(3.5, 4, 17, 16, 2.5); ctx.stroke()
      ctx.beginPath(); ctx.moveTo(3.5, 13); ctx.lineTo(8.2, 13); ctx.lineTo(9.5, 15.2); ctx.lineTo(14.5, 15.2); ctx.lineTo(15.8, 13); ctx.lineTo(20.5, 13); ctx.stroke()
    } else if (n === "settings") {
      ctx.beginPath(); ctx.arc(12, 12, 3.2, 0, Math.PI * 2); ctx.stroke()
      ctx.beginPath(); ctx.arc(12, 12, 7.1, 0, Math.PI * 2); ctx.stroke()
      for (var t = 0; t < 8; t++) {
        var an = t * Math.PI / 4, cs = Math.cos(an), sn = Math.sin(an)
        ctx.beginPath(); ctx.moveTo(12 + cs * 7.1, 12 + sn * 7.1); ctx.lineTo(12 + cs * 9.7, 12 + sn * 9.7); ctx.stroke()
      }
    } else if (n === "volume") {
      ctx.beginPath(); ctx.moveTo(4, 9.2); ctx.lineTo(8, 9.2); ctx.lineTo(13, 5); ctx.lineTo(13, 19); ctx.lineTo(8, 14.8); ctx.lineTo(4, 14.8); ctx.closePath(); ctx.fill()
      ctx.beginPath(); ctx.arc(13, 12, 4.6, -0.75, 0.75); ctx.stroke()
      ctx.beginPath(); ctx.arc(13, 12, 8, -0.72, 0.72); ctx.stroke()
    } else if (n === "brightness") {
      ctx.beginPath(); ctx.arc(12, 12, 4, 0, Math.PI * 2); ctx.fill()
      for (var b = 0; b < 8; b++) {
        var ba = b * Math.PI / 4
        ctx.beginPath(); ctx.moveTo(12 + Math.cos(ba) * 7, 12 + Math.sin(ba) * 7); ctx.lineTo(12 + Math.cos(ba) * 10, 12 + Math.sin(ba) * 10); ctx.stroke()
      }
    } else if (n === "speaker") {
      rr(5, 5, 14, 15, 4); ctx.stroke()
      ctx.beginPath(); ctx.arc(12, 14, 2.2, 0, Math.PI * 2); ctx.fill()
      ctx.beginPath(); ctx.arc(12, 8, 1, 0, Math.PI * 2); ctx.fill()
    }
    ctx.restore()
  }
}
