// Shared Island layout grid. Pure ES5 so QML and node tests use one source.
// Every structural size is a multiple of the 4 px base unit.

var base = 4

var home = {
  width: 720,
  band: 32,
  pad: 24,
  headerY: 40,
  headerH: 28,
  bodyY: 72,
  bottomPad: 8,
  bodyH: 144,
  calW: 216,
  colGap: 24,
  calMonthW: 48,
  weekCellW: 24,
  calHeaderH: 40,
  dividerY: 44,
  eventsY: 48,
  eventH: 32,
  eventBarH: 24,
  idleGridY: 48,
  tileH: 44,
  tileGap: 8,
  actionSize: 32,
  actionH: 28,
  actionGap: 4,
  art: 112,
  artGap: 16,
  artY: 16,
  playerTitleY: 0,
  playerTitleH: 20,
  playerArtistY: 24,
  playerArtistH: 18,
  playerIdentityY: 44,
  playerIdentityH: 14,
  playerProgressY: 60,
  playerControlsY: 80,
  pickerListY: 40,
  pickerRowH: 32,
  pickerRowGap: 4
}

var utility = {
  pad: 24,
  headerH: 72,
  bottomPad: 8
}

var messages = {
  headH: 28,
  sectionGap: 12,
  cols: 2,
  colGap: 12,
  rowGap: 8,
  tileH: 56,
  emptyH: 144,
  tilePad: 12,
  avatar: 36,
  avatarGap: 12,
  badgeH: 20,
  badgeMinW: 24,
  badgePad: 12,
  summaryH: 24,
  summaryPad: 12,
  actionH: 28,
  actionW: 96
}

var shelf = {
  rowH: 56,
  gap: 8,
  emptyH: 144,
  pad: 12,
  actionH: 28,
  actionPad: 10,
  actionGap: 8,
  scrollGutter: 12,
  scrollW: 4
}

function stackHeight(rows, rowH, gap) {
  if (rows <= 0) return 0
  return rows * rowH + (rows - 1) * gap
}

function evenColumnWidth(total, cols, gap) {
  if (cols <= 0) return 0
  return (total - gap * (cols - 1)) / cols
}

function homeColumns(width) {
  if (width > 0 && width < 640) {
    var mainW = Math.max(0, width - home.pad * 2)
    return {
      stacked: true,
      mainX: home.pad,
      mainW: mainW,
      calendarX: Math.round((width - home.calW) / 2),
      calendarW: home.calW,
      calendarGap: 12
    }
  }
  var wideMainW = width - home.pad * 2 - home.calW - home.colGap
  return {
    stacked: false,
    mainX: home.pad,
    mainW: wideMainW,
    calendarX: home.pad + wideMainW + home.colGap,
    calendarW: home.calW,
    calendarGap: 0
  }
}

if (typeof module !== "undefined") {
  module.exports = {
    base: base,
    home: home,
    utility: utility,
    messages: messages,
    shelf: shelf,
    stackHeight: stackHeight,
    evenColumnWidth: evenColumnWidth,
    homeColumns: homeColumns
  }
}
