const test = require("node:test")
const assert = require("node:assert/strict")
const Shelf = require("../Shelf.js")

const NOW = 2000000

function modelOf(paths) {
  let model = Shelf.initial()
  for (const p of paths) model = Shelf.add(model, ["file://" + p], NOW).model
  return model
}

test("removeMany removes exactly the requested paths and keeps the model when nothing matches", () => {
  const model = modelOf(["/tmp/a", "/tmp/b", "/tmp/c"])
  const next = Shelf.removeMany(model, ["/tmp/a", "/tmp/c", "/nope"])
  assert.deepEqual(next.items.map(x => x.path), ["/tmp/b"])
  assert.equal(Shelf.removeMany(model, ["/nope"]), model)
  assert.equal(Shelf.removeMany(model, []), model)
})

test("rows reverse presentation order without touching timestamps or the stored model", () => {
  const model = modelOf(["/tmp/a", "/tmp/b", "/tmp/c"])
  const before = JSON.stringify(model)
  assert.deepEqual(Shelf.rows(model, NOW, false).map(x => x.path), ["/tmp/c", "/tmp/b", "/tmp/a"])
  assert.deepEqual(Shelf.rows(model, NOW, true).map(x => x.path), ["/tmp/a", "/tmp/b", "/tmp/c"])
  assert.equal(JSON.stringify(model), before)
})

test("uriForPath encodes each segment and rejects non-local or malformed paths", () => {
  assert.equal(Shelf.uriForPath("/tmp/a b/c#d.txt"), "file:///tmp/a%20b/c%23d.txt")
  assert.equal(Shelf.uriForPath("/tmp/a\u00e9"), "file:///tmp/a%C3%A9")
  assert.equal(Shelf.uriForPath("relative/a"), "")
  assert.equal(Shelf.uriForPath(""), "")
  assert.equal(Shelf.uriForPath("/tmp/a\u0000b"), "")
  assert.equal(Shelf.parseUri(Shelf.uriForPath("/tmp/a b/c#d.txt")), "/tmp/a b/c#d.txt")
})

test("selection supports plain, toggle, range, and select-all with stable visible order", () => {
  let rows = Shelf.rows(modelOf(["/tmp/a", "/tmp/b", "/tmp/c", "/tmp/d"]), NOW, false)
  assert.deepEqual(rows.map(x => x.path), ["/tmp/d", "/tmp/c", "/tmp/b", "/tmp/a"])

  let sel = Shelf.emptySelection()
  sel = Shelf.clickSelection(sel, rows, "/tmp/b", {})
  assert.deepEqual(sel, { selected: ["/tmp/b"], anchor: "/tmp/b" })

  sel = Shelf.clickSelection(sel, rows, "/tmp/a", { toggle: true })
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/b", "/tmp/a"])

  sel = Shelf.clickSelection(sel, rows, "/tmp/d", { shift: true })
  // Anchor is /tmp/a (last toggle), so the range is visible rows /tmp/d../tmp/a.
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/d", "/tmp/c", "/tmp/b", "/tmp/a"])

  sel = Shelf.clickSelection(sel, rows, "/tmp/c", { toggle: true })
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/d", "/tmp/b", "/tmp/a"])

  sel = Shelf.clickSelection(sel, rows, "/tmp/a", { toggle: true })
  sel = Shelf.clickSelection(sel, rows, "/tmp/b", { toggle: true })
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/d"])

  sel = Shelf.clickSelection(sel, rows, "/tmp/a", { shift: true })
  // Shift range replaces the selection with the anchored visible range.
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/b", "/tmp/a"])

  sel = Shelf.clickSelection(sel, rows, "/tmp/missing", { shift: true })
  assert.deepEqual(Shelf.selectedPaths(sel, rows), ["/tmp/b", "/tmp/a"])

  assert.deepEqual(Shelf.selectAll(rows).selected, ["/tmp/d", "/tmp/c", "/tmp/b", "/tmp/a"])
  assert.deepEqual(Shelf.selectAll([]), { selected: [], anchor: "" })
})

test("reconcile drops removed rows and keeps membership across reverse order", () => {
  const model = modelOf(["/tmp/a", "/tmp/b", "/tmp/c"])
  const newer = Shelf.rows(model, NOW, false)
  const older = Shelf.rows(model, NOW, true)
  let sel = Shelf.selectAll(newer)
  assert.deepEqual(Shelf.selectedPaths(sel, newer), ["/tmp/c", "/tmp/b", "/tmp/a"])
  sel = Shelf.reconcile(sel, older)
  assert.deepEqual(Shelf.selectedPaths(sel, older), ["/tmp/a", "/tmp/b", "/tmp/c"])
  assert.equal(sel.anchor, "/tmp/c")

  const afterRemove = Shelf.rows(Shelf.remove(model, "/tmp/c"), NOW, false)
  sel = Shelf.reconcile(sel, afterRemove)
  assert.deepEqual(sel.selected, ["/tmp/b", "/tmp/a"])
  assert.equal(sel.anchor, "")

  const cleared = Shelf.reconcile(sel, [])
  assert.deepEqual(cleared, { selected: [], anchor: "" })
})

test("dragPayload carries exactly selected existing rows in visible order", () => {
  const rows = Shelf.rows(modelOf(["/tmp/a", "/tmp/b", "/tmp/c"]), NOW, false)
  let sel = Shelf.clickSelection(Shelf.emptySelection(), rows, "/tmp/b", {})
  sel = Shelf.clickSelection(sel, rows, "/tmp/a", { toggle: true })
  const p = Shelf.dragPayload(sel, rows)
  assert.deepEqual(p.paths, ["/tmp/b", "/tmp/a"])
  assert.deepEqual(p.uris, ["file:///tmp/b", "file:///tmp/a"])
  assert.equal(p.uriList, "file:///tmp/b\r\nfile:///tmp/a\r\n")
  assert.equal(p.text, "/tmp/b\n/tmp/a")

  const older = Shelf.rows(modelOf(["/tmp/a", "/tmp/b", "/tmp/c"]), NOW, true)
  const pr = Shelf.dragPayload(Shelf.reconcile(sel, older), older)
  assert.deepEqual(pr.paths, ["/tmp/a", "/tmp/b"])
  assert.equal(pr.uriList, "file:///tmp/a\r\nfile:///tmp/b\r\n")
  assert.equal(pr.text, "/tmp/a\n/tmp/b")

  const spaceRows = [{ path: "/tmp/a b.txt", name: "a b.txt", dir: "/tmp" }]
  const pspace = Shelf.dragPayload(
    Shelf.clickSelection(Shelf.emptySelection(), spaceRows, "/tmp/a b.txt", {}), spaceRows)
  assert.equal(pspace.uriList, "file:///tmp/a%20b.txt\r\n")
  assert.equal(pspace.text, "/tmp/a b.txt")

  // A selected path that disappeared from the rows is not in the payload.
  const gone = Shelf.dragPayload(sel, rows.filter(r => r.path !== "/tmp/b"))
  assert.deepEqual(gone.paths, ["/tmp/a"])
  assert.equal(Shelf.dragPayload(Shelf.emptySelection(), rows).uriList, "")
})

test("decodeItems validates helper output and preserves oldest-first order", () => {
  const good = Shelf.decodeItems(JSON.stringify({ items: [
    { path: "/tmp/a", at: 10 }, { path: "/tmp/b", at: 20 }] }))
  assert.equal(good.ok, true)
  assert.deepEqual(good.items, [{ path: "/tmp/a", at: 10 }, { path: "/tmp/b", at: 20 }])

  for (const bad of [
    "not json", "{}", "{\"items\":{}}", "[]", "null",
    "{\"items\":[{\"path\":\"relative\",\"at\":1}]}",
    "{\"items\":[{\"path\":\"/tmp/a\u0000b\",\"at\":1}]}",
    "{\"items\":[{\"path\":\"/tmp/a\",\"at\":-1}]}",
    "{\"items\":[{\"path\":\"/tmp/a\",\"at\":1.5}]}",
    "{\"items\":[{\"path\":\"/tmp/a\",\"at\":\"1\"}]}",
    "{\"items\":[{\"path\":\"/tmp/a\"}]}"
  ]) {
    const res = Shelf.decodeItems(bad)
    assert.equal(res.ok, false, bad)
    assert.notEqual(res.error, "", bad)
    assert.deepEqual(res.items, [], bad)
  }
})
