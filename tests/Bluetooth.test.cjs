'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Bluetooth = require('../Bluetooth.js')

test('audio keeps only connected audio devices', () => {
  const list = Bluetooth.audio([
    { address: 'A', connected: true, icon: 'audio-headset' },
    { address: 'B', connected: false, icon: 'audio-headphones' },
    { address: 'C', connected: true, icon: 'phone' }
  ])
  assert.deepEqual(list.map(d => d.address), ['A'])
  assert.deepEqual(Bluetooth.audio(null), [])
})

test('first device list is a baseline and a new connection emits one edge', () => {
  const a = { address: 'A', name: 'Buds', icon: 'audio-headset', connected: true }
  let r = Bluetooth.step(Bluetooth.initial(), [a])
  assert.equal(r.edges.length, 0)
  assert.equal(r.model.seen, true)
  const b = { address: 'B', name: 'Keys', icon: 'audio-headset', connected: true, batteryAvailable: true, battery: 0.62 }
  const next = Bluetooth.step(r.model, [a, b])
  assert.equal(next.edges.length, 1)
  assert.deepEqual(next.edges[0], { address: 'B', name: 'Keys', battery: 0.62 })
  assert.equal(Bluetooth.step(next.model, [b, a]).model, next.model)
})

test('card-only activity shows battery percent or name', () => {
  const a = Bluetooth.activity([{ name: 'Buds', batteryAvailable: true, battery: 0.62 }])
  assert.equal(a.active, true)
  assert.equal(a.cardOnly, true)
  assert.equal(a.text, '62%')
  assert.equal(a.card, 'Buds 62%')
  const b = Bluetooth.activity([{ name: 'Keys', batteryAvailable: false }])
  assert.equal(b.text, 'Keys')
  assert.equal(Bluetooth.activity([]).active, false)
})
