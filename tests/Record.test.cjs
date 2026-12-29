const test = require("node:test")
const assert = require("node:assert/strict")
const Record = require("../Record.js")

test("parse accepts active recording metadata and fails closed on bad input", () => {
  assert.deepEqual(Record.parse('{"active":true,"since":1234,"pid":99}'), { active: true, since: 1234, pid: 99 })
  assert.deepEqual(Record.parse("not json"), { active: false, since: 0, pid: 0 })
  assert.deepEqual(Record.parse(""), { active: false, since: 0, pid: 0 })
})

test("elapsed uses the start timestamp or falls back to the first observed time", () => {
  const active = { active: true, since: 1000 }
  assert.equal(Record.elapsedMs(active, 5000, 0), 4000)
  assert.equal(Record.elapsedMs({ active: true, since: 0 }, 5000, 2000), 3000)
  assert.equal(Record.elapsedMs({ active: true, since: 0 }, 5000, 0), 0)
  assert.equal(Record.elapsedMs({ active: false, since: 1000 }, 5000, 0), 0)
  assert.equal(Record.elapsedMs(null, 5000, 1000), 0)
})

test("clock formats elapsed time without a leading zero hour", () => {
  assert.equal(Record.clock(0), "00:00")
  assert.equal(Record.clock(61000), "01:01")
  assert.equal(Record.clock(3661000), "1:01:01")
  assert.equal(Record.clock(-500), "00:00")
})
