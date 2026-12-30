'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Media = require('../Media.js')

function player(overrides) {
  return Object.assign({
    dbusName: 'org.example.Player',
    identity: 'Player',
    desktopEntry: 'player',
    title: 'Track',
    artist: 'Artist',
    album: 'Album',
    artUrl: '',
    playing: true,
    length: 200,
    position: 30,
    canControl: true,
    canSeek: true,
    canGoNext: true,
    canGoPrevious: true,
    canTogglePlaying: true,
    shuffle: false,
    shuffleSupported: true,
    loopState: 'none',
    loopSupported: true,
    rate: 1,
    minRate: 0.5,
    maxRate: 2,
    positionSupported: true
  }, overrides || {})
}

test('pick prefers the held player, then playing, then the most recent paused player inside the grace window', () => {
  const now = 1700000000000
  const a = { dbusName: 'a', playing: false }
  const b = { dbusName: 'b', playing: true }
  const c = { dbusName: 'c', playing: false }
  const last = { a: now - 1000, c: now - 5000, b: now - 100 }
  assert.equal(Media.pick([a, b, c], '', last, now), b)
  assert.equal(Media.pick([a, b, c], 'a', last, now), a)
  assert.equal(Media.pick([a, b, c], 'missing', last, now), b)
  assert.equal(Media.pick([a, c], '', last, now), a)
  assert.equal(Media.pick([], '', last, now), null)
  assert.equal(Media.pick([{ dbusName: 'old', playing: false }], '', { old: now - Media.PAUSE_GRACE_MS - 1 }, now), null)
  assert.equal(Media.pick([{ dbusName: 'edge', playing: false }], '', { edge: now - Media.PAUSE_GRACE_MS }, now).dbusName, 'edge')
})

test('formatting, remaining time, and seek clamping are safe for invalid input', () => {
  assert.equal(Media.fmt(0), '0:00')
  assert.equal(Media.fmt(59.9), '0:59')
  assert.equal(Media.fmt(60), '1:00')
  assert.equal(Media.fmt(3661), '1:01:01')
  assert.equal(Media.fmt(-4), '0:00')
  assert.equal(Media.fmt('nope'), '0:00')
  assert.equal(Media.fmtRemaining(30, 200), '-2:50')
  assert.equal(Media.fmtRemaining(500, 200), '-0:00')
  assert.equal(Media.fmtRemaining(10, 0), '')
  assert.equal(Media.seekTarget(0.5, 200), 100)
  assert.equal(Media.seekTarget(-1, 200), 0)
  assert.equal(Media.seekTarget(2, 200), 200)
  assert.equal(Media.seekTarget(0.5, 0), 0)
  assert.equal(Media.seekSeconds(150, 200), 150)
  assert.equal(Media.seekSeconds(-3, 200), 0)
  assert.equal(Media.seekSeconds(999, 200), 200)
  assert.equal(Media.seekSeconds(NaN, 200), 0)
  assert.equal(Media.seekSeconds(10, 0), 0)
})

test('art URLs permit local data/file art and gated public https only', () => {
  assert.equal(Media.artUrl('file:///tmp/a.png', false), 'file:///tmp/a.png')
  assert.equal(Media.artUrl('DATA:image/png;base64,abc', false), 'DATA:image/png;base64,abc')
  assert.equal(Media.artUrl('https://cdn.example.com/a.jpg', false), '')
  assert.equal(Media.artUrl('https://cdn.example.com/a.jpg', true), 'https://cdn.example.com/a.jpg')
  assert.equal(Media.artUrl('http://cdn.example.com/a.jpg', true), '')
  assert.equal(Media.artUrl('https://user:pass@cdn.example.com/a.jpg', true), '')
  assert.equal(Media.artUrl('https://localhost/a.jpg', true), '')
  assert.equal(Media.artUrl('https://127.0.0.1/a.jpg', true), '')
  assert.equal(Media.artUrl('https://[::1]/a.jpg', true), '')
  assert.equal(Media.artUrl('https:///a.jpg', true), '')
  assert.equal(Media.artUrl('', true), '')
  assert.equal(Media.artUrl('https://cdn.example.com/' + 'a'.repeat(2100), true), '')
})

test('capabilities require advertised support and a controllable player', () => {
  const full = Media.capabilities(player())
  assert.equal(full.canControl, true)
  assert.equal(full.canShuffle, true)
  assert.equal(full.canLoop, true)
  assert.equal(full.canRate, true)
  assert.equal(full.minRate, 0.5)
  assert.equal(full.maxRate, 2)
  assert.equal(full.canSeek, true)
  assert.equal(full.canNext, true)
  assert.equal(full.canPrevious, true)
  assert.equal(full.canToggle, true)
  assert.equal(full.positionSupported, true)

  const bare = Media.capabilities({})
  assert.equal(bare.canControl, true)
  assert.equal(bare.canShuffle, false)
  assert.equal(bare.canLoop, false)
  assert.equal(bare.canRate, false)
  assert.equal(bare.canSeek, false)
  assert.equal(bare.canNext, false)
  assert.equal(bare.canPrevious, false)
  assert.equal(bare.canToggle, false)
  assert.equal(bare.positionSupported, true)

  const uncontrolled = Media.capabilities(player({ canControl: false }))
  for (const key of ['canShuffle', 'canLoop', 'canRate', 'canSeek', 'canNext', 'canPrevious', 'canToggle']) {
    assert.equal(uncontrolled[key], false, key)
  }

  for (const range of [
    { minRate: 1, maxRate: 1 },
    { minRate: 0, maxRate: 2 },
    { minRate: 2, maxRate: 1 },
    { minRate: NaN, maxRate: 2 },
    { minRate: 0.5, maxRate: Infinity }
  ]) {
    assert.equal(Media.capabilities(player(range)).canRate, false, JSON.stringify(range))
  }
  assert.equal(Media.capabilities(player({ positionSupported: false })).positionSupported, false)
  assert.equal(Media.capabilities(null).canSeek, false)
})

test('shuffle parsing and loop normalization map real MPRIS enum values', () => {
  assert.equal(Media.parseShuffle(true), true)
  assert.equal(Media.parseShuffle(false), false)
  assert.equal(Media.parseShuffle(1), true)
  assert.equal(Media.parseShuffle('0'), false)
  assert.equal(Media.parseShuffle('true'), true)
  assert.equal(Media.parseShuffle('yes'), null)
  assert.equal(Media.parseShuffle(2), null)

  assert.equal(Media.parseLoop(0), 'none')
  assert.equal(Media.parseLoop(1), 'track')
  assert.equal(Media.parseLoop(2), 'playlist')
  assert.equal(Media.parseLoop(3), '')
  assert.equal(Media.parseLoop('OFF'), 'none')
  assert.equal(Media.parseLoop('one'), 'track')
  assert.equal(Media.parseLoop('All'), 'playlist')
  assert.equal(Media.parseLoop('bogus'), '')
  assert.equal(Media.parseLoop(null), '')
  assert.equal(Media.normalizeLoop(undefined), 'none')
  assert.equal(Media.normalizeLoop('track'), 'track')
  assert.equal(Media.normalizeLoop(9), 'none')

  assert.equal(Media.loopValue('none'), 0)
  assert.equal(Media.loopValue('track'), 1)
  assert.equal(Media.loopValue('playlist'), 2)
  assert.equal(Media.loopValue('nonsense'), 0)
  assert.equal(Media.loopLabel('none'), 'Off')
  assert.equal(Media.loopLabel('track'), 'Track')
  assert.equal(Media.loopLabel('playlist'), 'Playlist')
  assert.equal(Media.nextLoop('none'), 'playlist')
  assert.equal(Media.nextLoop('playlist'), 'track')
  assert.equal(Media.nextLoop('track'), 'none')
  assert.equal(Media.nextLoop('nonsense'), 'playlist')
})

test('rate normalization, labels, choices, and cycling respect the advertised range', () => {
  assert.equal(Media.rateLabel(1), '1\u00D7')
  assert.equal(Media.rateLabel(1.5), '1.5\u00D7')
  assert.equal(Media.rateLabel(1.999), '2\u00D7')
  assert.equal(Media.rateLabel(0), '1\u00D7')
  assert.equal(Media.rateLabel('bad'), '1\u00D7')

  assert.equal(Media.normalizeRate(0.1, 0.5, 2), 0.5)
  assert.equal(Media.normalizeRate(4, 0.5, 2), 2)
  assert.equal(Media.normalizeRate(0, 0.5, 2), 1)
  assert.equal(Media.normalizeRate(1.25, 1, 1), 1.25)
  assert.equal(Media.normalizeRate('x', 0.5, 2), 1)
  assert.equal(Media.effectiveRate(player({ rate: 3, minRate: 0.5, maxRate: 2 })), 2)
  assert.equal(Media.effectiveRate({}), 1)

  assert.deepEqual(Media.rateChoices(0.5, 2, 1), [0.5, 0.75, 1, 1.25, 1.5, 2])
  assert.deepEqual(Media.rateChoices(1, 1.5, 1), [1, 1.25, 1.5])
  assert.deepEqual(Media.rateChoices(0.8, 1.6, 1.1), [0.8, 1, 1.1, 1.25, 1.5, 1.6])
  assert.deepEqual(Media.rateChoices(1, 1, 1), [1])
  assert.deepEqual(Media.rateChoices(2.5, 4, 3), [2.5, 3, 4])
  assert.equal(Media.nextRate(1, 0.5, 2), 1.25)
  assert.equal(Media.nextRate(2, 0.5, 2), 0.5)
  assert.equal(Media.nextRate(1.1, 0.8, 1.6), 1.25)
  assert.equal(Media.nextRate(3, 2.5, 4), 4)
  assert.equal(Media.nextRate(4, 2.5, 4), 2.5)
  assert.equal(Media.nextRate(1, 1, 1), 1)
})

test('writePlan refuses every unsupported action and encodes only real MPRIS writes', () => {
  const p = player()
  assert.deepEqual(Media.writePlan(p, 'shuffle'), { field: 'shuffle', value: true })
  assert.deepEqual(Media.writePlan(player({ shuffle: true }), 'shuffle'), { field: 'shuffle', value: false })
  assert.deepEqual(Media.writePlan(p, 'shuffle', '0'), { field: 'shuffle', value: false })
  assert.equal(Media.writePlan(p, 'shuffle', 'bogus'), null)
  assert.equal(Media.writePlan(player({ shuffleSupported: false }), 'shuffle'), null)
  assert.equal(Media.writePlan(player({ canControl: false }), 'shuffle'), null)

  assert.deepEqual(Media.writePlan(p, 'loop'), { field: 'loopState', value: 2, loopName: 'playlist' })
  assert.deepEqual(Media.writePlan(player({ loopState: 'playlist' }), 'loop'), { field: 'loopState', value: 1, loopName: 'track' })
  assert.deepEqual(Media.writePlan(player({ loopState: 'track' }), 'loop'), { field: 'loopState', value: 0, loopName: 'none' })
  assert.deepEqual(Media.writePlan(p, 'loop', 2), { field: 'loopState', value: 2, loopName: 'playlist' })
  assert.deepEqual(Media.writePlan(p, 'loop', 'none'), { field: 'loopState', value: 0, loopName: 'none' })
  assert.equal(Media.writePlan(p, 'loop', 'bogus'), null)
  assert.equal(Media.writePlan(player({ loopSupported: false }), 'loop'), null)
  assert.equal(Media.writePlan(player({ canControl: false }), 'loop'), null)

  assert.deepEqual(Media.writePlan(p, 'rate'), { field: 'rate', value: 1.25, rateLabel: '1.25\u00D7' })
  assert.deepEqual(Media.writePlan(player({ rate: 2 }), 'rate'), { field: 'rate', value: 0.5, rateLabel: '0.5\u00D7' })
  assert.deepEqual(Media.writePlan(p, 'rate', 1.5), { field: 'rate', value: 1.5, rateLabel: '1.5\u00D7' })
  assert.equal(Media.writePlan(p, 'rate', 3), null)
  assert.equal(Media.writePlan(p, 'rate', 0), null)
  assert.equal(Media.writePlan(p, 'rate', 'nope'), null)
  assert.equal(Media.writePlan(player({ minRate: 1, maxRate: 1 }), 'rate'), null)
  assert.equal(Media.writePlan(player({ canControl: false }), 'rate', 1.5), null)

  assert.deepEqual(Media.writePlan(p, 'toggle'), { field: 'transport', value: 'toggle' })
  assert.deepEqual(Media.writePlan(p, 'next'), { field: 'transport', value: 'next' })
  assert.deepEqual(Media.writePlan(p, 'previous'), { field: 'transport', value: 'previous' })
  assert.equal(Media.writePlan(player({ canTogglePlaying: false }), 'toggle'), null)
  assert.equal(Media.writePlan(player({ canGoNext: false }), 'next'), null)
  assert.equal(Media.writePlan(player({ canGoPrevious: false }), 'previous'), null)
  assert.equal(Media.writePlan(player({ canControl: false }), 'toggle'), null)
  assert.equal(Media.writePlan(p, 'favorite'), null)

  assert.deepEqual(Media.writePlan(p, 'seek', 123.4), { field: 'position', value: 123.4 })
  assert.deepEqual(Media.writePlan(p, 'seek', 999), { field: 'position', value: 200 })
  assert.deepEqual(Media.writePlan(p, 'seek', -5), { field: 'position', value: 0 })
  assert.equal(Media.writePlan(p, 'seek', 'bad'), null)
  assert.equal(Media.writePlan(player({ canSeek: false }), 'seek', 10), null)
  assert.equal(Media.writePlan(player({ positionSupported: false }), 'seek', 10), null)
  assert.equal(Media.writePlan(player({ length: 0 }), 'seek', 10), null)
  assert.equal(Media.writePlan(player({ length: NaN }), 'seek', 10), null)
})

test('applyWrite restores reported state when a write fails and adopts the attempted value only on success', () => {
  const reported = { shuffle: false, loopState: 'none', rate: 1 }
  assert.deepEqual(
    Media.applyWrite(reported, { field: 'shuffle', value: true }, true),
    { shuffle: true, loopState: 'none', rate: 1 }
  )
  assert.deepEqual(
    Media.applyWrite(reported, { field: 'loopState', value: 2, loopName: 'playlist' }, true),
    { shuffle: false, loopState: 'playlist', rate: 1 }
  )
  assert.deepEqual(
    Media.applyWrite(reported, { field: 'rate', value: 1.5, rateLabel: '1.5\u00D7' }, true),
    { shuffle: false, loopState: 'none', rate: 1.5 }
  )
  assert.deepEqual(
    Media.applyWrite(reported, { field: 'shuffle', value: true }, false),
    { shuffle: false, loopState: 'none', rate: 1 }
  )
  assert.deepEqual(
    Media.applyWrite({ shuffle: true, loopState: 1, rate: 1.25 }, { field: 'rate', value: 0.5 }, false),
    { shuffle: true, loopState: 'track', rate: 1.25 }
  )
  assert.deepEqual(Media.applyWrite(null, { field: 'shuffle', value: true }, true), { shuffle: true, loopState: 'none', rate: 1 })
  assert.deepEqual(Media.applyWrite(reported, null, true), reported)
})

test('controls normalizes activity capabilities and mode values for the QML control row', () => {
  const a = Media.activity(player({ shuffle: true, loopState: 'playlist', rate: 1.25 }), 5000, false, 42.5)
  const c = Media.controls(a)
  assert.equal(c.hasMedia, true)
  assert.equal(c.canControl, true)
  assert.equal(c.canShuffle, true)
  assert.equal(c.shuffle, true)
  assert.equal(c.canLoop, true)
  assert.equal(c.loopState, 'playlist')
  assert.equal(c.loopLabel, 'Playlist')
  assert.equal(c.canRate, true)
  assert.equal(c.rate, 1.25)
  assert.equal(c.rateLabel, '1.25\u00D7')
  assert.equal(c.canPrevious, true)
  assert.equal(c.canNext, true)
  assert.equal(c.canTogglePlaying, true)
  assert.equal(c.playing, true)
  assert.equal(c.canSeek, true)
  assert.equal(c.positionSupported, true)
  assert.equal(c.position, 42.5)
  assert.equal(c.length, 200)

  const none = Media.controls(null)
  assert.equal(none.hasMedia, false)
  assert.equal(none.canShuffle, false)
  assert.equal(none.canLoop, false)
  assert.equal(none.loopState, 'none')
  assert.equal(none.canRate, false)
  assert.equal(none.rate, 1)
  assert.equal(none.position, 0)
  assert.equal(none.length, 0)

  const weird = Media.controls({ active: true, loopState: 2, rate: -1, position: -5, length: 'bad' })
  assert.equal(weird.loopState, 'playlist')
  assert.equal(weird.rate, 1)
  assert.equal(weird.position, 0)
  assert.equal(weird.length, 0)
})

test('activity keeps legacy fields and adds capability-gated mode and position fields', () => {
  assert.deepEqual(Media.activity(null, 1000, true), {
    id: 'media', active: false, priority: Media.PRIORITY, text: '', glyph: '', card: ''
  })

  const p = player({ artUrl: 'https://cdn.example.com/art.jpg', shuffle: true, loopState: 'track', rate: 1.5 })
  const a = Media.activity(p, 1000, true)
  assert.equal(a.id, 'media')
  assert.equal(a.active, true)
  assert.equal(a.priority, Media.PRIORITY)
  assert.equal(a.text, 'Track')
  assert.equal(a.card, 'Track')
  assert.equal(a.artist, 'Artist')
  assert.equal(a.subtitle, 'Artist')
  assert.equal(a.identity, 'Player')
  assert.equal(a.desktopEntry, 'player')
  assert.equal(a.art, 'https://cdn.example.com/art.jpg')
  assert.equal(a.playing, true)
  assert.equal(a.position, 30)
  assert.equal(a.length, 200)
  assert.equal(a.dbusName, 'org.example.Player')
  assert.equal(a.canControl, true)
  assert.equal(a.canSeek, true)
  assert.equal(a.canGoNext, true)
  assert.equal(a.canGoPrevious, true)
  assert.equal(a.canTogglePlaying, true)
  assert.equal(a.positionSupported, true)
  assert.equal(a.shuffle, true)
  assert.equal(a.canShuffle, true)
  assert.equal(a.shuffleSupported, true)
  assert.equal(a.loopState, 'track')
  assert.equal(a.loopLabel, 'Track')
  assert.equal(a.canLoop, true)
  assert.equal(a.loopSupported, true)
  assert.equal(a.rate, 1.5)
  assert.equal(a.rateLabel, '1.5\u00D7')
  assert.equal(a.minRate, 0.5)
  assert.equal(a.maxRate, 2)
  assert.equal(a.canRate, true)

  const overridden = Media.activity(p, 1000, false, 77.25)
  assert.equal(overridden.position, 77.25)
  assert.equal(overridden.art, '')
  assert.equal(Media.activity(p, 1000, true, -4).position, 30)
  assert.equal(Media.activity(player({ position: -9 }), 1000, false).position, 0)

  const limited = Media.activity(player({
    canControl: false, shuffleSupported: false, loopSupported: false, canSeek: true,
    positionSupported: false, title: '', identity: 'Fallback', album: 'Only Album', artist: ''
  }), 1000, false)
  assert.equal(limited.text, 'Fallback')
  assert.equal(limited.subtitle, 'Only Album')
  assert.equal(limited.canControl, false)
  assert.equal(limited.canSeek, false)
  assert.equal(limited.canGoNext, false)
  assert.equal(limited.canGoPrevious, false)
  assert.equal(limited.canTogglePlaying, false)
  assert.equal(limited.canShuffle, false)
  assert.equal(limited.canLoop, false)
  assert.equal(limited.canRate, false)
  assert.equal(limited.positionSupported, false)
})

test('monotonic clock never moves backwards when the wall clock steps back', () => {
  let clock = Media.createClock(10000)
  assert.deepEqual(clock, { wall: 10000, monoMs: 0 })
  let step = Media.advanceClock(clock, 10450)
  assert.equal(step.monoMs, 450)
  assert.deepEqual(step.clock, { wall: 10450, monoMs: 450 })
  assert.deepEqual(clock, { wall: 10000, monoMs: 0 })

  clock = step.clock
  step = Media.advanceClock(clock, 9000)
  assert.equal(step.monoMs, 450)
  assert.equal(step.clock.wall, 10450)
  step = Media.advanceClock(step.clock, 11050)
  assert.equal(step.monoMs, 1050)

  assert.equal(Media.advanceClock(null, 5000).monoMs, 0)
  assert.equal(Media.advanceClock({ wall: 10, monoMs: 20 }, NaN).monoMs, 20)
})

test('position anchor interpolates with rate, pauses, seeks, and resets on track changes', () => {
  assert.equal(Media.durationMs(200), 200000)
  assert.equal(Media.durationMs(0), 0)
  assert.equal(Media.durationMs('bad'), 0)

  let anchor = Media.createAnchor('track', 10000, 1000, true, 1.5, 60000)
  assert.deepEqual(anchor, { trackKey: 'track', positionMs: 10000, at: 1000, playing: true, rate: 1.5 })
  assert.equal(Media.positionAt(anchor, 3000, 60000), 13000)
  assert.equal(Media.positionAt(anchor, 3000, 12000), 12000)
  assert.equal(Media.positionAt(anchor, 0, 60000), 10000)
  assert.equal(Media.positionAt(anchor, 3000, 0), 13000)
  assert.equal(Media.positionAt(null, 3000, 60000), 0)
  assert.equal(Media.positionAt(anchor, 3000, 12000), 12000)

  anchor = Media.applyEvent(anchor, { type: 'pause' }, 3000, 60000)
  assert.equal(anchor.playing, false)
  assert.equal(anchor.positionMs, 13000)
  assert.equal(anchor.rate, 1.5)
  assert.equal(Media.positionAt(anchor, 8000, 60000), 13000)

  anchor = Media.applyEvent(anchor, { type: 'play' }, 9000, 60000)
  assert.equal(anchor.playing, true)
  assert.equal(anchor.positionMs, 13000)
  assert.equal(Media.positionAt(anchor, 11000, 60000), 16000)

  anchor = Media.applyEvent(anchor, { type: 'rate', rate: 2 }, 11000, 60000)
  assert.equal(anchor.positionMs, 16000)
  assert.equal(anchor.rate, 2)
  assert.equal(Media.positionAt(anchor, 12000, 60000), 18000)

  anchor = Media.applyEvent(anchor, { type: 'seek', positionMs: 5000 }, 12000, 60000)
  assert.equal(anchor.positionMs, 5000)
  assert.equal(anchor.at, 12000)
  assert.equal(anchor.playing, true)
  assert.equal(Media.positionAt(anchor, 13000, 60000), 7000)

  anchor = Media.applyEvent(anchor, { type: 'sample', positionMs: 8000, playing: false, rate: 1 }, 14000, 60000)
  assert.deepEqual(anchor, { trackKey: 'track', positionMs: 8000, at: 14000, playing: false, rate: 1 })

  anchor = Media.applyEvent(anchor, { type: 'track', trackKey: 'next', positionMs: 0, playing: true, rate: 1.25 }, 15000, 60000)
  assert.equal(anchor.trackKey, 'next')
  assert.equal(anchor.positionMs, 0)
  assert.equal(anchor.playing, true)
  assert.equal(Media.positionAt(anchor, 17000, 60000), 2500)

  assert.equal(Media.createAnchor('x', -5, 0, true, 1, 10000).positionMs, 0)
  assert.equal(Media.createAnchor('x', 99999, 0, true, 1, 10000).positionMs, 10000)
  assert.equal(Media.createAnchor('x', 0, 0, true, 100, 10000).rate, 16)
  assert.equal(Media.createAnchor('x', 0, 0, true, -2, 10000).rate, 1)
  assert.equal(Media.applyEvent(null, { type: 'play' }, 100, 10000).playing, true)
})

test('anchorKey identifies player and track metadata but ignores duration', () => {
  const a = player({ dbusName: 'a', title: 'T', artist: 'A', album: 'L', length: 200 })
  const b = player({ dbusName: 'a', title: 'T', artist: 'A', album: 'L', length: 999 })
  assert.equal(Media.anchorKey(a), Media.anchorKey(b))
  assert.notEqual(Media.anchorKey(a), Media.anchorKey(player({ ...a, dbusName: 'b' })))
  assert.notEqual(Media.anchorKey(a), Media.anchorKey(player({ ...a, title: 'Other' })))
  assert.notEqual(Media.anchorKey(a), Media.anchorKey(player({ ...a, artist: 'Other' })))
  assert.notEqual(Media.anchorKey(a), Media.anchorKey(player({ ...a, album: 'Other' })))
  assert.equal(Media.anchorKey(null), '')
  assert.equal(Media.anchorKey({}), JSON.stringify(['', '', '', '']))
})

test('reconcileAnchor resyncs on fresh samples and transport changes without chasing a frozen report', () => {
  assert.deepEqual(Media.reconcileAnchor(null, null, 0, null), { anchor: null, reportedMs: -1, pending: null })

  let state = { reportedMs: -1, pending: null }
  let res = Media.reconcileAnchor(null, player({ position: 30 }), 1000, state)
  assert.equal(res.anchor.trackKey, Media.anchorKey(player()))
  assert.equal(res.anchor.positionMs, 30000)
  assert.equal(res.anchor.playing, true)
  assert.equal(res.reportedMs, 30000)
  assert.equal(res.pending, null)

  // Frozen reported position: the anchor keeps interpolating instead of snapping back.
  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ position: 30 }), 6000, state)
  assert.equal(res.anchor.positionMs, 30000)
  assert.equal(Media.positionAt(res.anchor, 6000, 200000), 35000)

  // A new reported sample inside tolerance is ignored; one outside it resyncs.
  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ position: 35.2 }), 6000, state)
  assert.equal(res.anchor.positionMs, 30000)
  assert.equal(res.reportedMs, 35200)

  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ position: 38 }), 6000, state)
  assert.equal(res.anchor.positionMs, 38000)
  assert.equal(res.reportedMs, 38000)

  // Play/pause and rate changes re-anchor at the interpolated position.
  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ position: 38, playing: false }), 9000, state)
  assert.equal(res.anchor.playing, false)
  assert.equal(res.anchor.positionMs, 41000)
  assert.equal(res.reportedMs, 38000)

  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ position: 38, playing: true, rate: 1.5 }), 9000, state)
  assert.equal(res.anchor.playing, true)
  assert.equal(res.anchor.rate, 1.5)
  assert.equal(res.anchor.positionMs, 41000)

  // Track replacement resets the anchor even if the position looks stale.
  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(res.anchor, player({ title: 'Next', position: 0 }), 9000, state)
  assert.equal(res.anchor.trackKey, Media.anchorKey(player({ title: 'Next' })))
  assert.equal(res.anchor.positionMs, 0)
  assert.equal(res.pending, null)
})

test('reconcileAnchor holds a seek target, ignores stale reports, and settles after the window expires', () => {
  const p = player({ position: 10, length: 200, playing: true, rate: 1 })
  let res = Media.reconcileAnchor(null, p, 1000, { reportedMs: -1, pending: null })
  let anchor = res.anchor
  let state = { reportedMs: res.reportedMs, pending: res.pending }

  anchor = Media.applyEvent(anchor, { type: 'seek', positionMs: 100000, playing: true, rate: 1 }, 1000, 200000)
  state = { reportedMs: state.reportedMs, pending: { targetMs: 100000, at: 1000 } }

  // Stale reported position while the seek is pending is ignored.
  res = Media.reconcileAnchor(anchor, player({ position: 10.2 }), 1500, state)
  assert.equal(res.anchor.positionMs, 100000)
  assert.equal(Media.positionAt(res.anchor, 1500, 200000), 100500)
  assert.deepEqual(res.pending, { targetMs: 100000, at: 1000 })
  assert.equal(res.reportedMs, 10200)

  // Transport change while pending is followed without moving to the stale report.
  state = { reportedMs: res.reportedMs, pending: res.pending }
  res = Media.reconcileAnchor(anchor, player({ position: 10.2, playing: false }), 2000, state)
  assert.equal(res.anchor.playing, false)
  assert.equal(res.anchor.positionMs, 101000)
  assert.deepEqual(res.pending, { targetMs: 100000, at: 1000 })

  // A report at the expected seek target confirms and clears pending.
  anchor = Media.applyEvent(anchor, { type: 'seek', positionMs: 100000, playing: true, rate: 1 }, 1000, 200000)
  state = { reportedMs: 10200, pending: { targetMs: 100000, at: 1000 } }
  res = Media.reconcileAnchor(anchor, player({ position: 100.5 }), 2000, state)
  assert.equal(res.pending, null)
  assert.equal(res.anchor.positionMs, 100500)
  assert.equal(res.reportedMs, 100500)

  // If the player never reports the target, the pending seek expires and falls
  // back to the player's reported state.
  res = Media.reconcileAnchor(anchor, player({ position: 10.2 }), 4001, state)
  assert.equal(res.pending, null)
  assert.equal(res.anchor.positionMs, 10200)
  assert.equal(Media.positionAt(res.anchor, 4001, 200000), 10200)
})

test('lyricsView reports explicit states and clamps the active synced line', () => {
  const lines = [
    { timeMs: 0, text: 'Zero' },
    { timeMs: 5000, text: 'Five' },
    { timeMs: 10000, text: 'Ten' }
  ]
  const syncedSession = { lyrics: { status: 'ok', synced: true, lines: lines } }

  assert.deepEqual(Media.lyricsView(false, true, syncedSession, 1), {
    enabled: false, state: 'off', synced: false, lines: [], activeIndex: -1,
    activeText: '', message: '', error: ''
  })
  assert.equal(Media.lyricsView(false, false, syncedSession, 0).state, 'off')

  const empty = Media.lyricsView(true, false, syncedSession, 0)
  assert.equal(empty.state, 'empty')
  assert.equal(empty.message, 'No track playing')
  assert.deepEqual(empty.lines, [])

  const loading = Media.lyricsView(true, true, null, -1)
  assert.equal(loading.state, 'loading')
  assert.equal(loading.message, 'Loading lyrics')
  assert.equal(Media.lyricsView(true, true, { lyrics: null }, -1).state, 'loading')
  assert.equal(Media.lyricsView(true, true, { lyrics: 3 }, -1).state, 'loading')

  const synced = Media.lyricsView(true, true, syncedSession, 1)
  assert.equal(synced.enabled, true)
  assert.equal(synced.state, 'synced')
  assert.equal(synced.synced, true)
  assert.deepEqual(synced.lines, lines)
  assert.equal(synced.activeIndex, 1)
  assert.equal(synced.activeText, 'Five')
  assert.equal(synced.message, '')
  assert.equal(synced.error, '')

  const beforeFirst = Media.lyricsView(true, true, syncedSession, -1)
  assert.equal(beforeFirst.activeIndex, -1)
  assert.equal(beforeFirst.activeText, '')

  const pastEnd = Media.lyricsView(true, true, syncedSession, 99)
  assert.equal(pastEnd.activeIndex, 2)
  assert.equal(pastEnd.activeText, 'Ten')

  // QML may hand over an array-like sequence rather than a JS Array.
  const arrayLike = { lyrics: { status: 'ok', synced: true, lines: { length: 2, 0: lines[0], 1: lines[1] } } }
  const fromArrayLike = Media.lyricsView(true, true, arrayLike, 1)
  assert.equal(fromArrayLike.state, 'synced')
  assert.deepEqual(fromArrayLike.lines, [lines[0], lines[1]])
  assert.equal(fromArrayLike.activeText, 'Five')

  const staticView = Media.lyricsView(true, true, {
    lyrics: { status: 'ok', synced: false, lines: [{ timeMs: 0, text: 'Line one' }, { timeMs: 0, text: 'Line two' }] }
  }, 1)
  assert.equal(staticView.state, 'static')
  assert.equal(staticView.synced, false)
  assert.equal(staticView.activeIndex, -1)
  assert.equal(staticView.activeText, '')
  assert.equal(staticView.lines.length, 2)

  const noMatch = Media.lyricsView(true, true, { lyrics: { status: 'no-match', synced: false, lines: [] } }, -1)
  assert.equal(noMatch.state, 'no-match')
  assert.equal(noMatch.message, 'No lyrics found')
  assert.equal(noMatch.error, '')

  const timedOut = Media.lyricsView(true, true, {
    lyrics: { status: 'unavailable', synced: false, lines: [], error: 'timeout' }
  }, -1)
  assert.equal(timedOut.state, 'unavailable')
  assert.equal(timedOut.error, 'timeout')
  assert.equal(timedOut.message, 'Lyrics unavailable (timeout)')

  const fallback = Media.lyricsView(true, true, { lyrics: { status: 'unavailable', synced: false, lines: [] } }, -1)
  assert.equal(fallback.state, 'unavailable')
  assert.equal(fallback.error, 'unavailable')
  assert.equal(fallback.message, 'Lyrics unavailable (unavailable)')
})

test('asLines copies arrays and array-like values safely', () => {
  assert.deepEqual(Media.asLines([1, 2]), [1, 2])
  assert.deepEqual(Media.asLines({ length: 2, 0: 'a', 1: 'b' }), ['a', 'b'])
  assert.deepEqual(Media.asLines(null), [])
  assert.deepEqual(Media.asLines({}), [])
})
