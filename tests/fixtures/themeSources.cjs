"use strict"

const dark = {
  base: {
    background: '#1f1f28', foreground: '#dcd7ba', accent: '#7e9cd8',
    urgent: '#e46876', warning: '#e6c384', muted: '#a6a182'
  },
  bar: { background: '#cc1f1f28', text: '#dcd7ba', accent: '#7e9cd8' },
  notifications: { background: '#f21f1f28', text: '#dcd7ba', accent: '#7e9cd8', border: '#957fb8' },
  popups: { background: '#f21f1f28', text: '#dcd7ba', accent: '#7e9cd8', border: '#54546d' }
}

const light = {
  base: {
    background: '#f5f5f5', foreground: '#222222', accent: '#0066cc',
    urgent: '#cc0000', warning: '#aa5500', muted: '#777777'
  },
  bar: { background: '#d9f5f5f5', text: '#222222', accent: '#0066cc' },
  notifications: { background: '#f2f5f5f5', text: '#222222', accent: '#0066cc', border: '#999999' },
  popups: { background: '#f2f5f5f5', text: '#222222', accent: '#0066cc', border: '#999999' }
}

const lowContrast = {
  base: {
    background: '#808080', foreground: '#818181', accent: '#7f7f7f',
    urgent: '#828282', warning: '#858585', muted: '#7e7e7e'
  },
  bar: { background: '#808080', text: '#818181', accent: '#7f7f7f' },
  notifications: { background: '#808080', text: '#818181', accent: '#7f7f7f' },
  popups: { background: '#808080', text: '#818181', accent: '#7f7f7f' }
}

module.exports = { dark, light, lowContrast }
