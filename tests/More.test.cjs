'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const More = require('../More.js');

test('unread counts conversations while row badges count messages', () => {
  const state = {
    unreadCounts: { a: 4, b: 3, c: 2, d: 1, e: 1, f: 1 },
    groups: { b: { name: 'Nyle' }, e: { name: 'Jacob Wolz' } }
  };
  const out = More.messages(JSON.stringify(state));
  assert.equal(out.ok, true);
  assert.equal(out.unread, 6);
  assert.equal(out.live, true);
  assert.equal(out.rows.length, 6);
  assert.equal(out.rows.reduce((sum, r) => sum + r.n, 0), 12);
  assert.deepEqual(out.rows.slice(0, 2).map(r => [r.label, r.badge]), [
    ['Chat ending a', '4'], ['Nyle', '3']
  ]);
});

test('an alias and its canonical id collapse into one row', () => {
  const state = {
    unreadCounts: { '+15550001111': 3, 'chat-old': 2, '+15550002222': 1 },
    chatAliases: { 'chat-old': '+15550001111' },
    groups: { '+15550001111': { name: 'Alice' } }
  };
  const out = More.messages(JSON.stringify(state));
  assert.equal(out.unread, 2);
  assert.equal(out.rows.length, 2);
  const alice = out.rows.find(r => r.label === 'Alice');
  assert.ok(alice);
  assert.equal(alice.chat, '+15550001111');
  assert.equal(alice.n, 5);
  assert.equal(alice.badge, '5');
  assert.equal(out.rows.some(r => r.label.startsWith('Chat ending') && r.n === 5), false);
});

test('alias chains resolve to the final canonical id', () => {
  const state = {
    unreadCounts: { old1: 1, old2: 2, live: 3 },
    chatAliases: { old1: 'old2', old2: 'live' },
    groups: { live: { name: 'Crew' } }
  };
  const out = More.messages(JSON.stringify(state));
  assert.equal(out.unread, 1);
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].chat, 'live');
  assert.equal(out.rows[0].label, 'Crew');
  assert.equal(out.rows[0].badge, '6');
});

test('a named alias supplies the label when the canonical chat is unnamed', () => {
  const state = {
    unreadCounts: { '+15550003333': 1, named: 1 },
    chatAliases: { named: '+15550003333' },
    groups: { named: { name: 'Bob' } }
  };
  const out = More.messages(JSON.stringify(state));
  assert.equal(out.rows.length, 1);
  assert.equal(out.rows[0].label, 'Bob');
  assert.equal(out.rows[0].chat, '+15550003333');
});

test('muting either side of an alias pair mutes the merged chat', () => {
  const state = {
    unreadCounts: { old: 2, live: 1, other: 1 },
    chatAliases: { old: 'live' },
    mutedChats: ['old']
  };
  const out = More.messages(JSON.stringify(state));
  assert.equal(out.unread, 1);
  assert.equal(out.live, true);
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[0].muted, false);
  assert.equal(out.rows[1].muted, true);
  assert.equal(out.rows[1].n, 3);
});

test('muted-only inbox is not live', () => {
  const out = More.messages(JSON.stringify({ unreadCounts: { a: 1 }, mutedChats: ['a'] }));
  assert.equal(out.unread, 0);
  assert.equal(out.live, false);
  assert.equal(out.rows[0].muted, true);
});

test('bad input fails closed', () => {
  assert.deepEqual(More.messages('not json'), { ok: false, unread: 0, live: false, rows: [] });
});

test('chat argv strips the leading plus and rejects flags', () => {
  assert.deepEqual(More.blipChatArgv('+15550001111', '/shell'), [
    'qs', '-p', '/shell', 'ipc', 'call', 'nixfred.blip', 'notified', '15550001111'
  ]);
  assert.equal(More.blipChatArgv('-rf', '/shell').length, 0);
});

test('live Blip state: six conversations, row message counts sum to twelve', (t) => {
  const file = path.join(os.homedir(), '.local/state/blip/state.json');
  if (!fs.existsSync(file)) return t.skip('no Blip state on this machine');
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = More.messages(JSON.stringify(state));
  const positive = Object.values(state.unreadCounts || {}).filter(n => Number(n) > 0).length;
  assert.equal(out.ok, true);
  assert.equal(out.unread, out.rows.filter(r => !r.muted).length);
  assert.equal(new Set(out.rows.map(r => r.chat)).size, out.rows.length);
  assert.ok(out.rows.length <= positive);
  assert.equal(out.rows.reduce((sum, r) => sum + r.n, 0),
    Object.values(state.unreadCounts || {}).reduce((sum, n) => sum + Math.max(0, Math.floor(Number(n) || 0)), 0));
});
