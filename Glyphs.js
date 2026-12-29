// Glyphs used by the remaining card pages: media transport, the page tabs,
// the shelf, and Blip messages. ES5, no Qt types; node tests load it with require().

function cp(n) {
  n -= 0x10000
  return String.fromCharCode(0xD800 + (n >> 10), 0xDC00 + (n & 0x3FF))
}

// Nerd Font Material Design glyphs (plane 15).
var GLYPHS = {
  play: cp(0xF040A),      // nf-md-play
  pause: cp(0xF03E4),     // nf-md-pause
  next: cp(0xF04AD),      // nf-md-skip_next
  previous: cp(0xF04AE),  // nf-md-skip_previous
  cancel: cp(0xF0156),    // nf-md-close
  music: cp(0xF075A),     // nf-md-music
  home: cp(0xF02DC),      // nf-md-home
  message: cp(0xF0369),   // nf-md-message_text
  settings: cp(0xF0493),  // nf-md-cog
  check: cp(0xF012C),     // nf-md-check
  person: cp(0xF0009),    // nf-md-account_circle
  open: cp(0xF03CC),      // nf-md-open_in_new
  folder: cp(0xF024B),    // nf-md-folder
  copy: cp(0xF018F)       // nf-md-content_copy
}

// A glyph by name; the open-in-new glyph for an unknown name.
function glyph(name) { return GLYPHS[name] || GLYPHS.open }

// Label for a media control; toggle shows what a press will do.
function controlLabel(action, a) {
  switch (action) {
    case "toggle": return a && a.playing ? GLYPHS.pause : GLYPHS.play
    case "next": return GLYPHS.next
    case "previous": return GLYPHS.previous
    default: return ""
  }
}

// The hint a media control shows on hover: what a press will do.
function controlHint(action, a) {
  switch (action) {
    case "toggle": return a && a.playing ? "Pause" : "Play"
    case "next": return "Next track"
    case "previous": return "Previous track"
    default: return ""
  }
}

if (typeof module !== "undefined") module.exports = {
  GLYPHS: GLYPHS, controlLabel: controlLabel, controlHint: controlHint, glyph: glyph
}
