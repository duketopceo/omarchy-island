'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Drives = require('../Drives.js')

function drive(over) {
  return Object.assign({
    path: '/dev/sdb',
    name: 'sdb',
    label: 'USB DISK',
    model: 'USB Flash Drive',
    vendor: 'SanDisk',
    size: 16000000000,
    transport: 'usb',
    removable: true,
    mounted: false,
    mountpoints: [],
    mountPath: '',
    swap: false,
    partitions: [],
    targets: []
  }, over)
}

function target(path, over) {
  return Object.assign({
    path, name: path.slice(5), type: 'part', label: '', fstype: 'vfat', uuid: '',
    size: 8000000000, readOnly: false, mounted: false, mountpoints: [], mountPath: '', swap: false
  }, over)
}

function snap(devices) {
  return { ok: true, source: 'lsblk', devices, error: '' }
}

test('isDevicePath accepts kernel block nodes and rejects traversal, flags and subpaths', () => {
  assert.equal(Drives.isDevicePath('/dev/sdb'), true)
  assert.equal(Drives.isDevicePath('/dev/sdb1'), true)
  assert.equal(Drives.isDevicePath('/dev/mmcblk0p1'), true)
  assert.equal(Drives.isDevicePath('/dev/nvme0n1'), true)
  assert.equal(Drives.isDevicePath('/dev/disk/by-id/usb-123'), false)
  assert.equal(Drives.isDevicePath('/dev/../sda'), false)
  assert.equal(Drives.isDevicePath('/dev/sda1 --force'), false)
  assert.equal(Drives.isDevicePath('/dev/'), false)
  assert.equal(Drives.isDevicePath('sdb1'), false)
  assert.equal(Drives.isDevicePath('/tmp/sdb1'), false)
  assert.equal(Drives.isDevicePath(null), false)
  assert.equal(Drives.isDevicePath(''), false)
})

test('argv builds udisksctl mount, unmount and power-off with no force flag', () => {
  assert.deepEqual(Drives.argv('mount', '/dev/sdb1'),
    ['udisksctl', 'mount', '-b', '/dev/sdb1', '--no-user-interaction'])
  assert.deepEqual(Drives.argv('unmount', '/dev/sdb1'),
    ['udisksctl', 'unmount', '-b', '/dev/sdb1', '--no-user-interaction'])
  assert.deepEqual(Drives.argv('eject', '/dev/sdb'),
    ['udisksctl', 'power-off', '-b', '/dev/sdb', '--no-user-interaction'])
  for (const action of ['mount', 'unmount', 'eject']) {
    const a = Drives.argv(action, '/dev/sdb1')
    assert.equal(a.indexOf('-f'), -1)
    assert.equal(a.indexOf('--force'), -1)
  }
  assert.equal(Drives.argv('format', '/dev/sdb1'), null)
  assert.equal(Drives.argv('mount', '/dev/../sda'), null)
  assert.equal(Drives.argv('mount', '/dev/sdb1; rm -rf /'), null)
  assert.equal(Drives.argv('mount', ''), null)
})

test('parseSnapshot reports real mount state and path, ignoring stale flags', () => {
  const raw = snap([
    drive({
      mounted: false,
      mountpoints: [],
      mountPath: '',
      partitions: [
        target('/dev/sdb1', { mounted: false, mountpoints: [], mountPath: '' }),
        target('/dev/sdb2', { mounted: true, mountpoints: ['/run/media/luke/STORAGE'], mountPath: '/run/media/luke/STORAGE' })
      ],
      targets: [
        target('/dev/sdb1', { mounted: false, mountpoints: [], mountPath: '' }),
        target('/dev/sdb2', { mounted: true, mountpoints: ['/run/media/luke/STORAGE'], mountPath: '/run/media/luke/STORAGE' })
      ]
    }),
    drive({ path: '/dev/nvme0n1', name: 'nvme0n1', removable: false, model: 'APPLE SSD' }),
    drive({ path: '/dev/../sda', name: 'sda' })
  ])
  const parsed = Drives.parseSnapshot(raw)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.error, '')
  assert.equal(parsed.devices.length, 1)
  const d = parsed.devices[0]
  assert.equal(d.path, '/dev/sdb')
  assert.equal(d.mounted, true)
  assert.equal(d.mountPath, '/run/media/luke/STORAGE')
  assert.deepEqual(d.mountpoints, ['/run/media/luke/STORAGE'])
  assert.equal(d.partitions.length, 2)
  assert.equal(d.partitions[0].mounted, false)
  assert.equal(d.partitions[0].mountPath, '')
  assert.equal(d.partitions[1].mounted, true)
  assert.equal(d.partitions[1].mountPath, '/run/media/luke/STORAGE')

  // A stale mounted:true with no real absolute mount point is unmounted.
  const stale = Drives.parseSnapshot(snap([
    drive({ mounted: true, mountPath: '/gone', mountpoints: [], targets: [
      target('/dev/sdb1', { mounted: true, mountPath: '/gone', mountpoints: [] })
    ] })
  ]))
  assert.equal(stale.devices[0].mounted, false)
  assert.equal(stale.devices[0].mountPath, '')
  assert.deepEqual(stale.devices[0].mountpoints, [])
  assert.equal(stale.devices[0].partitions[0].mounted, false)

  // [SWAP] marks swap, not a mount path.
  const swapped = Drives.parseSnapshot(snap([
    drive({ targets: [target('/dev/sdb1', { mountpoints: ['[SWAP]'] })] })
  ]))
  assert.equal(swapped.devices[0].swap, true)
  assert.equal(swapped.devices[0].mounted, false)
  assert.equal(swapped.devices[0].mountPath, '')
})

test('parseSnapshot fails closed on malformed or error input and drops invalid targets', () => {
  for (const bad of ['', 'not json', '{}', '[]', 'null']) {
    const p = Drives.parseSnapshot(bad)
    assert.equal(p.ok, false)
    assert.deepEqual(p.devices, [])
    assert.notEqual(p.error, '')
  }
  const err = Drives.parseSnapshot(JSON.stringify({ ok: false, source: 'lsblk', devices: [], error: 'lsblk exited 1: permission denied' }))
  assert.equal(err.ok, false)
  assert.equal(err.error, 'lsblk exited 1: permission denied')
  const noArray = Drives.parseSnapshot({ ok: true, source: 'lsblk', devices: {} })
  assert.equal(noArray.ok, false)
  assert.notEqual(noArray.error, '')

  const mixed = Drives.parseSnapshot(snap([
    drive({ targets: [
      target('/dev/sdb1', { mountpoints: ['/media/a', '[SWAP]', 'relative/path', '/media/a'] }),
      target('/dev/../evil', { mountpoints: ['/media/evil'] })
    ] })
  ]))
  assert.equal(mixed.ok, true)
  assert.equal(mixed.devices.length, 1)
  assert.equal(mixed.devices[0].targets.length, 1)
  assert.deepEqual(mixed.devices[0].mountpoints, ['/media/a'])
  assert.equal(mixed.devices[0].swap, true)
})

test('step yields one insertion edge, coalesces partitions, tracks mount state and removal', () => {
  const empty = Drives.step(Drives.initial(), snap([]))
  assert.equal(empty.model.seen, true)
  assert.deepEqual(empty.inserted, [])
  assert.deepEqual(empty.removed, [])

  const first = Drives.step(empty.model, snap([
    drive({ targets: [target('/dev/sdb1')], partitions: [target('/dev/sdb1')] })
  ]))
  assert.equal(first.inserted.length, 1)
  assert.equal(first.inserted[0].path, '/dev/sdb')
  assert.equal(first.model.drives['/dev/sdb'].mounted, false)

  // A second partition event enriches the same drive row without a new insert.
  const twoParts = [
    target('/dev/sdb1'),
    target('/dev/sdb2', { mountpoints: ['/media/second'] })
  ]
  const second = Drives.step(first.model, snap([
    drive({ mounted: true, mountPath: '/media/second', mountpoints: ['/media/second'],
      targets: twoParts, partitions: twoParts })
  ]))
  assert.deepEqual(second.inserted, [])
  assert.equal(second.mounted.length, 1)
  assert.equal(second.mounted[0].path, '/dev/sdb')
  assert.equal(second.mounted[0].mountPath, '/media/second')
  assert.equal(Object.keys(second.model.drives).length, 1)

  const unmount = Drives.step(second.model, snap([
    drive({ targets: [target('/dev/sdb1')] })
  ]))
  assert.equal(unmount.unmounted.length, 1)
  assert.equal(unmount.unmounted[0].path, '/dev/sdb')
  assert.equal(unmount.model.drives['/dev/sdb'].mounted, false)

  // An error snapshot must not look like a removal.
  const errored = Drives.step(unmount.model, { ok: false, source: 'lsblk', devices: [], error: 'udevadm disappeared' })
  assert.equal(errored.model, unmount.model)
  assert.deepEqual(errored.removed, [])
  assert.equal(errored.error, 'udevadm disappeared')
  assert.equal(Object.keys(errored.model.drives).length, 1)

  // A good empty snapshot removes the drive; no stale mount path leaks out.
  const removed = Drives.step(unmount.model, snap([]))
  assert.deepEqual(removed.removed.map(d => d.path), ['/dev/sdb'])
  assert.equal('mountPath' in removed.removed[0], false)
  assert.equal('mounted' in removed.removed[0], false)
  assert.deepEqual(Drives.devices(snap([])), [])
  assert.equal(Drives.activity([]).active, false)
})

test('activity is one persistent drive activity with System page target', () => {
  const none = Drives.activity([])
  assert.equal(none.active, false)
  assert.equal(none.id, 'drives')
  assert.equal(none.page, 'system')

  const one = Drives.activity([Drives.parseSnapshot(snap([
    drive({ label: 'MEDIA', targets: [target('/dev/sdb1', { mountpoints: ['/run/media/luke/MEDIA'] })] })
  ])).devices[0]])
  assert.equal(one.active, true)
  assert.equal(one.id, 'drives')
  assert.equal(one.text, 'Drive')
  assert.equal(one.card, 'MEDIA · Mounted')
  assert.equal(one.page, 'system')
  assert.equal(one.section, 'drives')
  assert.equal(one.mountPath, '/run/media/luke/MEDIA')
  assert.equal(one.glyph, Drives.GLYPHS.usb)

  const two = Drives.activity([
    drive({ path: '/dev/sdb', label: '' , model: '' , vendor: '' , name: 'sdb' }),
    drive({ path: '/dev/sdc', label: 'BACKUP', model: 'Portable SSD' })
  ])
  assert.equal(two.active, true)
  assert.equal(two.count, 2)
  assert.equal(two.text, '2 drives')
  assert.equal(two.card, '2 removable drives')
  assert.equal(Drives.title(drive({ label: '', model: '', vendor: 'SanDisk', name: 'sdb' })), 'SanDisk')
})

test('ejectPlan unmounts every mount point before power-off and refuses invalid states', () => {
  const d = Drives.parseSnapshot(snap([
    drive({
      targets: [
        target('/dev/sdb1', { mountpoints: ['/media/one'] }),
        target('/dev/sdb2', { mountpoints: ['/media/two'] }),
        target('/dev/sdb3')
      ]
    })
  ])).devices[0]
  const plan = Drives.ejectPlan(d)
  assert.equal(plan.ok, true)
  assert.deepEqual(plan.mounted, ['/dev/sdb1', '/dev/sdb2'])
  assert.deepEqual(plan.steps.map(s => s.command), ['unmount', 'unmount', 'power-off'])
  assert.deepEqual(plan.steps[0].argv, ['udisksctl', 'unmount', '-b', '/dev/sdb1', '--no-user-interaction'])
  assert.deepEqual(plan.steps[1].argv, ['udisksctl', 'unmount', '-b', '/dev/sdb2', '--no-user-interaction'])
  assert.deepEqual(plan.steps[2].argv, ['udisksctl', 'power-off', '-b', '/dev/sdb', '--no-user-interaction'])
  for (const s of plan.steps) {
    assert.equal(s.argv.indexOf('-f'), -1)
    assert.equal(s.argv.indexOf('--force'), -1)
  }

  const clean = Drives.parseSnapshot(snap([
    drive({ targets: [target('/dev/sdb1')] })
  ])).devices[0]
  const cleanPlan = Drives.ejectPlan(clean)
  assert.equal(cleanPlan.ok, true)
  assert.deepEqual(cleanPlan.steps.map(s => s.command), ['power-off'])

  const swapped = Drives.parseSnapshot(snap([
    drive({ targets: [target('/dev/sdb1', { swap: true, mountpoints: ['[SWAP]'] })] })
  ])).devices[0]
  const swapPlan = Drives.ejectPlan(swapped)
  assert.equal(swapPlan.ok, false)
  assert.match(swapPlan.error, /swap/)
  assert.deepEqual(swapPlan.steps, [])

  const internal = { path: '/dev/nvme0n1', removable: false, targets: [] }
  assert.equal(Drives.ejectPlan(internal).ok, false)
  assert.equal(Drives.ejectPlan({ path: '/dev/../sdb', removable: true, targets: [] }).ok, false)
  assert.equal(Drives.ejectPlan(null).ok, false)
})

test('ejectReady allows power-off only when every unmount exited 0', () => {
  const d = Drives.parseSnapshot(snap([
    drive({ targets: [target('/dev/sdb1', { mountpoints: ['/a'] }), target('/dev/sdb2', { mountpoints: ['/b'] })] })
  ])).devices[0]
  const plan = Drives.ejectPlan(d)
  assert.equal(Drives.ejectReady(plan, [{ exitCode: 0 }, { exitCode: 0 }]), true)
  assert.equal(Drives.ejectReady(plan, [{ exitCode: 0 }]), false)
  assert.equal(Drives.ejectReady(plan, [{ exitCode: 0 }, { exitCode: 1 }]), false)
  assert.equal(Drives.ejectReady(plan, [{ exitCode: 1 }, { exitCode: 0 }, { exitCode: 0 }]), false)
  const clean = Drives.ejectPlan(Drives.parseSnapshot(snap([drive({ targets: [target('/dev/sdb1')] })])).devices[0])
  assert.equal(Drives.ejectReady(clean, []), true)
  assert.equal(Drives.ejectReady({ ok: false, steps: [] }, []), false)
})

test('commandError preserves the real udisksctl error text', () => {
  const e = Drives.commandError('mount', '/dev/sdb1', 1,
    'Error mounting /dev/sdb1: Not authorized to perform operation (polkit)', '')
  assert.equal(e.ok, false)
  assert.equal(e.action, 'mount')
  assert.equal(e.path, '/dev/sdb1')
  assert.equal(e.exitCode, 1)
  assert.match(e.error, /Not authorized/)
  const stdoutOnly = Drives.commandError('unmount', '/dev/sdb1', 1, '', 'target is busy')
  assert.equal(stdoutOnly.error, 'target is busy')
  const blank = Drives.commandError('eject', '/dev/sdb', 2, '', '')
  assert.equal(blank.error, 'udisksctl power-off failed (exit 2)')
})
