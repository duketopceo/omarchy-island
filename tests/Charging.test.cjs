'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Charging = require('../Charging.js')

test('parse validates integer capacity and tolerates a bad time-to-full', () => {
  assert.deepEqual(Charging.parse({ status: ' Charging ', capacity: ' 82 ', timeToFull: '5400' }),
    { status: 'Charging', capacity: 82, timeToFull: 5400 })
  assert.deepEqual(Charging.parse({ status: 'Full', capacity: '100', timeToFull: 'nope' }),
    { status: 'Full', capacity: 100, timeToFull: 0 })
  assert.equal(Charging.parse({ status: 'Charging', capacity: '101' }), null)
  assert.equal(Charging.parse({ status: 'Charging', capacity: 'abc' }), null)
})

test('first reading is a baseline and a plug-in edge shows a six-second notice', () => {
  let model = Charging.step(Charging.initial(), { status: 'Discharging', capacity: 40, timeToFull: 0 }, 1000)
  assert.equal(Charging.activity(model, 1000).active, false)
  model = Charging.step(model, { status: 'Charging', capacity: 41, timeToFull: 5400 }, 2000)
  const a = Charging.activity(model, 2000)
  assert.equal(a.active, true)
  assert.equal(a.text, '41%')
  assert.equal(a.card, '41% · 1h 30m to full')
  assert.equal(a.status, 'Charging')
  assert.equal(model.until, 2000 + Charging.NOTICE_MS)
  assert.equal(Charging.activity(model, model.until).active, false)
})

test('unchanged battery readings return the same model and baseline charger is silent', () => {
  const baseline = Charging.step(Charging.initial(), { status: 'Charging', capacity: 80, timeToFull: 1800 }, 1000)
  assert.equal(Charging.activity(baseline, 1000).active, false)
  const same = Charging.step(baseline, { status: 'Charging', capacity: 80, timeToFull: 1800 }, 6000)
  assert.equal(same, baseline)
})
