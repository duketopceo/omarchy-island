'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Pages = require('../Pages.js')

test('Home stays first and Settings never disappears', () => {
  assert.deepEqual(Pages.chips({ music: true, messages: true, shelf: false }).chips,
    ['music', 'messages', 'settings'])
  assert.deepEqual(Pages.chips({}).chips, ['music', 'settings'])
  assert.deepEqual(Pages.chips({ shelf: true }).chips, ['music', 'shelf', 'settings'])
})

test('page aliases and DynamicNotch-only surfaces normalize', () => {
  assert.equal(Pages.normalize('home'), 'music')
  assert.equal(Pages.normalize('now'), 'music')
  assert.equal(Pages.normalize('timer'), 'timer')
  assert.equal(Pages.normalize('recording'), 'recording')
  assert.equal(Pages.normalize('system'), 'system')
  assert.equal(Pages.normalize('bogus'), '')
})

test('System is reachable as an extra page without becoming a top-level chip', () => {
  assert.equal(Pages.reachable('system', {}), 'system')
  assert.equal(Pages.normalize('system'), 'system')
  assert.deepEqual(Pages.PAGE_IDS, ['music', 'messages', 'shelf', 'settings'])
  assert.equal(Pages.label('system'), 'System')
  assert.equal(Pages.icon('system'), 'settings')
  const chips = Pages.chips({ music: true, messages: true, shelf: true, recording: true }).chips
  assert.equal(chips.includes('system'), false)
})

test('Timer is always reachable; Screen Recording only while active', () => {
  assert.equal(Pages.reachable('timer', {}), 'timer')
  assert.equal(Pages.reachable('recording', {}), 'music')
  assert.equal(Pages.reachable('recording', { recording: true }), 'recording')
  const chips = Pages.chips({ recording: true }).chips
  assert.equal(chips.includes('timer'), false)
  assert.equal(chips.includes('recording'), false)
})

test('unavailable or unknown pages fall back to Home, then requested tabs when valid', () => {
  assert.equal(Pages.reachable('messages', { shelf: true }), 'music')
  assert.equal(Pages.reachable('messages', { messages: true, shelf: true }), 'messages')
  assert.equal(Pages.reachable('unknown', { music: true, messages: true }), 'music')
  assert.equal(Pages.reachable('unknown', {}), 'music')
})
