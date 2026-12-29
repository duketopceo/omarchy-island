const test = require("node:test")
const assert = require("node:assert/strict")
const Shelf = require("../Shelf.js")

const NOW = 1000000

test("parseUri accepts local file URLs and rejects other schemes and hosts", () => {
  assert.equal(Shelf.parseUri("file:///tmp/a%20b.txt"), "/tmp/a b.txt")
  assert.equal(Shelf.parseUri("file://localhost/tmp/a"), "/tmp/a")
  assert.equal(Shelf.parseUri("file://example.com/tmp/a"), "")
  assert.equal(Shelf.parseUri("https://example.com/a"), "")
  assert.equal(Shelf.parseUri("file:///bad%E0%A4%A"), "")
  assert.equal(Shelf.parseUri("file:///tmp/a/"), "/tmp/a")
})

test("add appends new files and moves duplicates to the newest slot", () => {
  const first = Shelf.add(Shelf.initial(), ["file:///tmp/a", "file:///tmp/b"], NOW)
  assert.equal(first.accepted, 2)
  assert.equal(first.rejected, 0)
  const second = Shelf.add(first.model, ["file:///tmp/a", "https://x"], NOW + 10)
  assert.equal(second.accepted, 1)
  assert.equal(second.rejected, 1)
  assert.deepEqual(second.model.items.map(x => x.path), ["/tmp/b", "/tmp/a"])
  assert.equal(second.model.items[1].at, NOW + 10)
})

test("add caps the shelf at thirty newest files", () => {
  let model = Shelf.initial()
  const uris = []
  for (let i = 0; i < 35; i++) uris.push("file:///tmp/" + i)
  model = Shelf.add(model, uris, NOW).model
  assert.equal(model.items.length, Shelf.MAX_ITEMS)
  assert.equal(model.items[0].path, "/tmp/5")
  assert.equal(model.items[29].path, "/tmp/34")
})

test("prune drops entries an hour old and rows return newest first", () => {
  const added = Shelf.add(Shelf.initial(), ["file:///tmp/a", "file:///tmp/b"], NOW).model
  assert.equal(Shelf.prune(added, NOW + Shelf.TTL_MS - 1), added)
  assert.deepEqual(Shelf.rows(added, NOW + Shelf.TTL_MS - 1).map(x => x.name), ["b", "a"])
  assert.deepEqual(Shelf.prune(added, NOW + Shelf.TTL_MS).items, [])
  assert.equal(Shelf.nextExpiryMs(added, NOW), Shelf.TTL_MS)
  assert.equal(Shelf.nextExpiryMs(Shelf.initial(), NOW), 0)
})

test("remove deletes one path and leaves unrelated entries", () => {
  const model = Shelf.add(Shelf.initial(), ["file:///tmp/a", "file:///tmp/b"], NOW).model
  assert.deepEqual(Shelf.remove(model, "/tmp/a").items.map(x => x.path), ["/tmp/b"])
  assert.equal(Shelf.live(Shelf.remove(model, "/tmp/a")), true)
  assert.equal(Shelf.activity(Shelf.remove(model, "/tmp/a")).text, "1 on shelf")
  assert.equal(Shelf.activity(Shelf.initial()), null)
})

test("activity is card-only and pluralizes the shelf count", () => {
  const model = Shelf.add(Shelf.initial(), ["file:///tmp/a", "file:///tmp/b"], NOW).model
  const a = Shelf.activity(model)
  assert.equal(a.id, "shelf")
  assert.equal(a.cardOnly, true)
  assert.equal(a.card, "2 files on the shelf")
  assert.equal(a.text, "2 on shelf")
})
