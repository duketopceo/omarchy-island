'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Vpn = require('../Vpn.js')

function row(id, state, server = '') {
  return { id, name: Vpn.NAMES[id], state, server }
}

test('parseStatus keeps known providers and only the read fields, with no duration', () => {
  const raw = {
    providers: [
      { id: 'nordvpn', name: 'Wrong', state: 'CONNECTED', server: '  us9367.nordvpn.com ', uptime: '2 hours', since: 123 },
      { id: 'tailscale', name: 'Also Wrong', state: 'disconnected', server: '', duration: 99 }
    ],
    errors: [{ provider: '', code: 'x', message: '  first\nmessage  ' }, { message: '' }, 'bad']
  }
  const out = Vpn.parseStatus(JSON.stringify(raw))
  assert.deepEqual(out.providers, [
    { id: 'nordvpn', name: 'NordVPN', state: 'connected', server: 'us9367.nordvpn.com' },
    { id: 'tailscale', name: 'Tailscale', state: 'disconnected', server: '' }
  ])
  for (const provider of out.providers) {
    assert.deepEqual(Object.keys(provider).sort(), ['id', 'name', 'server', 'state'])
  }
  assert.deepEqual(out.errors, [{ provider: '', code: 'x', message: 'first message' }])
  assert.equal(/uptime|duration|since/i.test(JSON.stringify(out)), false)
})

test('parseStatus accepts parsed objects and drops unknown or malformed entries explicitly', () => {
  assert.deepEqual(Vpn.parseStatus({ providers: [], errors: [] }), { providers: [], errors: [] })

  const out = Vpn.parseStatus({
    providers: [
      { id: 'evil', state: 'connected', server: 'x' },
      { id: 'tailscale', state: 'exploded', server: 'x' },
      { id: 'nordvpn', state: 'connected', server: 123 },
      { id: 'nordvpn', state: 'disconnected', server: 'duplicate' }
    ],
    errors: []
  })
  assert.deepEqual(out.providers, [row('nordvpn', 'connected')])
  assert.deepEqual(out.errors, [
    { provider: 'tailscale', code: 'malformed', message: 'Unreadable VPN provider state' }
  ])
})

test('parseStatus fails closed on malformed payloads', () => {
  for (const bad of ['not json', '', '{}', '[]', '{"providers":{}}', null, 7]) {
    const out = Vpn.parseStatus(bad)
    assert.deepEqual(out.providers, [])
    assert.equal(out.errors.length, 1)
    assert.equal(out.errors[0].code, 'malformed')
    assert.ok(out.errors[0].message.length > 0)
  }
})

test('controls allow connect only from disconnected and disconnect only from connected', () => {
  assert.equal(Vpn.canConnect(row('nordvpn', 'disconnected')), true)
  assert.equal(Vpn.canDisconnect(row('nordvpn', 'disconnected')), false)
  assert.equal(Vpn.canConnect(row('tailscale', 'connected')), false)
  assert.equal(Vpn.canDisconnect(row('tailscale', 'connected')), true)
  for (const state of ['connecting', 'disconnecting']) {
    assert.equal(Vpn.canConnect(row('nordvpn', state)), false)
    assert.equal(Vpn.canDisconnect(row('nordvpn', state)), false)
  }
  assert.equal(Vpn.canConnect(null), false)
  assert.equal(Vpn.canDisconnect(undefined), false)
  assert.equal(Vpn.canConnect({ id: 'evil', state: 'disconnected' }), false)
  assert.equal(Vpn.canDisconnect({ id: 'tailscale', state: 'bogus' }), false)
  assert.equal(Vpn.canConnect('disconnected'), false)
})

test('stateLabel maps known states and hides unknown ones', () => {
  assert.equal(Vpn.stateLabel('connected'), 'Connected')
  assert.equal(Vpn.stateLabel('disconnected'), 'Disconnected')
  assert.equal(Vpn.stateLabel('connecting'), 'Connecting')
  assert.equal(Vpn.stateLabel('disconnecting'), 'Disconnecting')
  assert.equal(Vpn.stateLabel('bogus'), '')
  assert.equal(Vpn.stateLabel(null), '')
})

test('parseAction keeps the re-read snapshot instead of assuming the opposite state', () => {
  const result = {
    action: 'connect',
    provider: 'nordvpn',
    ok: true,
    code: '',
    error: '',
    providers: [{ id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }],
    errors: []
  }
  const parsed = Vpn.parseAction(JSON.stringify(result))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.action, 'connect')
  assert.equal(parsed.provider, 'nordvpn')
  assert.equal(parsed.code, '')
  assert.equal(parsed.error, '')
  assert.deepEqual(parsed.snapshot.providers, [row('nordvpn', 'disconnected')])
  assert.deepEqual(parsed.snapshot.errors, [])
  assert.equal(Vpn.canConnect(parsed.snapshot.providers[0]), true)
})

test('parseAction preserves permission failure text and the disconnected snapshot', () => {
  const parsed = Vpn.parseAction({
    action: 'connect',
    provider: 'nordvpn',
    ok: false,
    code: 'permission',
    error: 'Permission denied accessing /run/nordvpn/nordvpnd.sock',
    providers: [{ id: 'nordvpn', name: 'NordVPN', state: 'disconnected', server: '' }],
    errors: []
  })
  assert.equal(parsed.ok, false)
  assert.equal(parsed.code, 'permission')
  assert.match(parsed.error, /Permission denied/)
  assert.deepEqual(parsed.snapshot.providers, [row('nordvpn', 'disconnected')])
})

test('parseAction fails closed on malformed responses', () => {
  const bad = [
    'not json',
    '',
    '{}',
    JSON.stringify({ action: 'connect', provider: 'nordvpn', ok: 'yes', providers: [], errors: [] }),
    JSON.stringify({ action: 'reboot', provider: 'nordvpn', ok: true, providers: [], errors: [] })
  ]
  for (const input of bad) {
    const parsed = Vpn.parseAction(input)
    assert.equal(parsed.ok, false)
    assert.equal(parsed.action, '')
    assert.equal(parsed.provider, '')
    assert.equal(parsed.code, 'malformed')
    assert.ok(parsed.error.length > 0)
    assert.deepEqual(parsed.snapshot.providers, [])
    assert.equal(parsed.snapshot.errors[0].code, 'malformed')
  }
})

test('poll cadence is one fixed positive interval', () => {
  assert.equal(Number.isInteger(Vpn.POLL_MS), true)
  assert.ok(Vpn.POLL_MS >= 10000)
})
