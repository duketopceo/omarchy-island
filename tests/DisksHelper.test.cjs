'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync, spawn } = require('node:child_process')

const helper = path.join(__dirname, '..', 'bin', 'island-disks')

const FAKE_LSBLK = `#!/usr/bin/env python3
import json, os, sys
p = os.environ["FAKE_STATE"]
with open(p) as f:
    data = json.load(f)
if data.get("lsblkExit"):
    sys.stderr.write(data.get("lsblkStderr", ""))
    sys.stdout.write(data.get("lsblkStdout", ""))
    sys.exit(int(data["lsblkExit"]))
if "lsblkRaw" in data:
    sys.stdout.write(data["lsblkRaw"])
else:
    sys.stdout.write(json.dumps(data["lsblk"]))
`

const FAKE_UDISKS = `#!/usr/bin/env python3
import json, os, sys
state_path = os.environ["FAKE_STATE"]
log_path = os.environ["FAKE_LOG"]
args = sys.argv[1:]
with open(log_path, "a") as log:
    log.write(json.dumps({"argv": args}) + "\\n")
def load():
    with open(state_path) as f:
        return json.load(f)
def save(data):
    tmp = state_path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, state_path)
def walk(nodes):
    for node in nodes:
        if not isinstance(node, dict):
            continue
        yield node
        yield from walk(node.get("children", []))
data = load()
cmd = args[0] if args else ""
block = args[args.index("-b") + 1] if "-b" in args else ""
behavior = data.get("behavior", {}).get(cmd + ":" + block, {})
code = int(behavior.get("exit", 0))
if code != 0:
    sys.stderr.write(behavior.get("stderr", ""))
    sys.stdout.write(behavior.get("stdout", ""))
    sys.exit(code)
mounts = behavior.get("mounts", {})
for dev_path, mps in mounts.items():
    for node in walk(data.get("lsblk", {}).get("blockdevices", [])):
        node_path = node.get("path") or ("/dev/" + str(node.get("name", "")))
        if node_path == dev_path:
            node["mountpoints"] = list(mps)
            node.pop("mountpoint", None)
remove = behavior.get("remove")
if remove:
    data["lsblk"]["blockdevices"] = [
        d for d in data["lsblk"]["blockdevices"]
        if d.get("path") != remove and ("/dev/" + str(d.get("name", ""))) != remove
    ]
save(data)
sys.stdout.write(behavior.get("stdout", ""))
`

const FAKE_UDEV = `#!/usr/bin/env python3
import json, os, sys, time
state_path = os.environ["FAKE_STATE"]
def load():
    with open(state_path) as f:
        return json.load(f)
def save(data):
    tmp = state_path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.replace(tmp, state_path)
time.sleep(0.25)
data = load()
drive = data.get("insert")
if drive is not None:
    present = any(d.get("path") == drive["path"] for d in data["lsblk"]["blockdevices"])
    if not present:
        data["lsblk"]["blockdevices"].append(drive)
    save(data)
for line in [
    "UDEV  [1] add /devices/x/sdb (block)",
    "UDEV  [1] add /devices/x/sdb/sdb1 (block)",
    "UDEV  [1] add /devices/x/sdb/sdb2 (block)"
]:
    print(line, flush=True)
time.sleep(0.25)
data = load()
if drive is not None:
    data["lsblk"]["blockdevices"] = [
        d for d in data["lsblk"]["blockdevices"] if d.get("path") != drive["path"]
    ]
    save(data)
print("UDEV  [2] remove /devices/x/sdb (block)", flush=True)
time.sleep(5)
`

function internalDisk() {
  return {
    name: 'nvme0n1', kname: 'nvme0n1', path: '/dev/nvme0n1', type: 'disk',
    subsystems: 'block:nvme:platform', tran: 'nvme', rm: false, hotplug: false,
    model: 'APPLE SSD', vendor: null, size: 2000111162880, fstype: null,
    label: null, uuid: null, mountpoints: [], ro: false, 'maj:min': '259:0',
    children: [
      {
        name: 'nvme0n1p1', kname: 'nvme0n1p1', path: '/dev/nvme0n1p1', type: 'part',
        subsystems: 'block:nvme:platform', tran: 'nvme', rm: false, hotplug: false,
        size: 524288000, fstype: 'vfat', label: 'EFI', uuid: 'EFI-UUID',
        mountpoints: ['/boot'], ro: false, 'maj:min': '259:1'
      }
    ]
  }
}

function usbDisk(opts = {}) {
  const oneMounted = opts.mounted !== false
  const sdb1 = {
    name: 'sdb1', kname: 'sdb1', path: '/dev/sdb1', type: 'part',
    subsystems: 'block:usb:scsi', tran: 'usb', rm: false, hotplug: true,
    size: 8000000000, fstype: opts.partFstype === undefined ? 'vfat' : opts.partFstype,
    label: opts.partLabel === undefined ? 'USB' : opts.partLabel,
    uuid: 'AAAA-1111', mountpoints: oneMounted ? ['/run/media/luke/USB'] : [],
    ro: false, 'maj:min': '8:17'
  }
  const sdb2 = {
    name: 'sdb2', kname: 'sdb2', path: '/dev/sdb2', type: 'part',
    subsystems: 'block:usb:scsi', tran: 'usb', rm: false, hotplug: true,
    size: 8000000000, fstype: 'ext4', label: 'DATA', uuid: 'BBBB-2222',
    mountpoints: opts.secondMounted ? ['/run/media/luke/DATA'] : [],
    ro: false, 'maj:min': '8:18'
  }
  return {
    name: 'sdb', kname: 'sdb', path: '/dev/sdb', type: 'disk',
    subsystems: 'block:usb:scsi', tran: 'usb', rm: opts.rm === undefined ? true : opts.rm,
    hotplug: true, model: opts.model === undefined ? 'USB DISK 3.0' : opts.model,
    vendor: opts.vendor === undefined ? 'SanDisk' : opts.vendor,
    size: 16000000000, fstype: null, label: null, uuid: null,
    mountpoints: [], ro: false, 'maj:min': '8:16', children: [sdb1, sdb2]
  }
}

function loopDisk() {
  return {
    name: 'loop0', kname: 'loop0', path: '/dev/loop0', type: 'loop',
    subsystems: 'block', tran: null, rm: false, hotplug: false,
    model: null, vendor: null, size: 1658511360, fstype: 'squashfs',
    label: null, uuid: null, mountpoints: [], ro: true, 'maj:min': '7:0'
  }
}

function makeEnv(t, initial) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'island-disks-'))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const statePath = path.join(tmp, 'state.json')
  const logPath = path.join(tmp, 'udisks.log')
  const root = path.join(tmp, 'root')
  fs.mkdirSync(root)
  const writeScript = (name, body) => {
    const p = path.join(tmp, name)
    fs.writeFileSync(p, body)
    fs.chmodSync(p, 0o755)
    return p
  }
  const lsblk = writeScript('lsblk-fake', FAKE_LSBLK)
  const udisks = writeScript('udisksctl-fake', FAKE_UDISKS)
  const udevadm = writeScript('udevadm-fake', FAKE_UDEV)
  fs.writeFileSync(statePath, JSON.stringify(initial))
  const env = { ...process.env, FAKE_STATE: statePath, FAKE_LOG: logPath }
  const readState = () => JSON.parse(fs.readFileSync(statePath, 'utf8'))
  const writeState = s => fs.writeFileSync(statePath, JSON.stringify(s))
  const calls = () => {
    if (!fs.existsSync(logPath)) return []
    return fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).argv)
  }
  const run = (args, extra = {}) => spawnSync('python3', [helper, ...args], {
    env, encoding: 'utf8', timeout: extra.timeout || 8000
  })
  return { tmp, statePath, logPath, root, lsblk, udisks, udevadm, env, readState, writeState, calls, run }
}

test('one-shot snapshot keeps only removable disks and reports real mount paths', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [internalDisk(), loopDisk(), usbDisk()] }
  })
  const r = fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root])
  assert.equal(r.status, 0, r.stderr)
  const snap = JSON.parse(r.stdout)
  assert.equal(snap.ok, true)
  assert.equal(snap.source, 'lsblk')
  assert.equal(snap.error, '')
  assert.equal(snap.devices.length, 1)
  const d = snap.devices[0]
  assert.equal(d.path, '/dev/sdb')
  assert.equal(d.removable, true)
  assert.equal(d.label, 'USB')
  assert.equal(d.model, 'USB DISK 3.0')
  assert.equal(d.vendor, 'SanDisk')
  assert.equal(d.transport, 'usb')
  assert.equal(d.size, 16000000000)
  assert.equal(d.mounted, true)
  assert.equal(d.mountPath, '/run/media/luke/USB')
  assert.deepEqual(d.mountpoints, ['/run/media/luke/USB'])
  assert.equal(d.partitions.length, 2)
  assert.equal(d.targets.length, 2)
  assert.equal(d.partitions[0].path, '/dev/sdb1')
  assert.equal(d.partitions[0].mounted, true)
  assert.equal(d.partitions[0].mountPath, '/run/media/luke/USB')
  assert.equal(d.partitions[1].path, '/dev/sdb2')
  assert.equal(d.partitions[1].mounted, false)
  assert.equal(d.partitions[1].mountPath, '')
  assert.deepEqual(fx.calls(), [])
})

test('one-shot fills missing metadata from the udev database under --root', t => {
  const disk = usbDisk({ mounted: false, model: null, vendor: null })
  disk.label = null
  disk.children[0].fstype = null
  disk.children[0].label = null
  disk.children[1].fstype = null
  disk.children[1].label = null
  const fx = makeEnv(t, { lsblk: { blockdevices: [disk] } })
  const dir = path.join(fx.root, 'run', 'udev', 'data')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'b8:16'), 'E:ID_MODEL=USB_Flash_Drive\nE:ID_VENDOR=SanDisk\nE:ID_BUS=usb\n')
  fs.writeFileSync(path.join(dir, 'b8:17'), 'E:ID_FS_TYPE=vfat\nE:ID_FS_LABEL=PHOTOS\n')
  const r = fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root])
  assert.equal(r.status, 0, r.stderr)
  const d = JSON.parse(r.stdout).devices[0]
  assert.equal(d.model, 'USB Flash Drive')
  assert.equal(d.vendor, 'SanDisk')
  assert.equal(d.transport, 'usb')
  assert.equal(d.partitions[0].fstype, 'vfat')
  assert.equal(d.partitions[0].label, 'PHOTOS')
  assert.equal(d.label, 'PHOTOS')
})

test('snapshot errors are explicit: failed, malformed, missing lsblk and empty input', t => {
  const fx = makeEnv(t, { lsblkExit: 1, lsblkStderr: 'lsblk: permission denied' })
  let r = fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root])
  assert.notEqual(r.status, 0)
  let snap = JSON.parse(r.stdout)
  assert.equal(snap.ok, false)
  assert.deepEqual(snap.devices, [])
  assert.match(snap.error, /permission denied/)

  fx.writeState({ lsblkRaw: '{not valid json' })
  r = fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root])
  assert.notEqual(r.status, 0)
  snap = JSON.parse(r.stdout)
  assert.equal(snap.ok, false)
  assert.match(snap.error, /invalid JSON/)

  const missing = path.join(fx.tmp, 'no-such-lsblk')
  r = fx.run(['--once', '--lsblk', missing, '--root', fx.root])
  assert.notEqual(r.status, 0)
  snap = JSON.parse(r.stdout)
  assert.equal(snap.ok, false)
  assert.match(snap.error, /not found/)

  fx.writeState({ lsblk: { blockdevices: [internalDisk(), loopDisk()] } })
  r = fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root])
  assert.equal(r.status, 0, r.stderr)
  snap = JSON.parse(r.stdout)
  assert.equal(snap.ok, true)
  assert.deepEqual(snap.devices, [])
})

test('mount action uses validated argv, re-reads real state and refuses non-removable paths', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [internalDisk(), usbDisk({ mounted: false })] },
    behavior: {
      'mount:/dev/sdb1': { exit: 0, mounts: { '/dev/sdb1': ['/run/media/luke/USB'] } }
    }
  })
  const r = fx.run(['--action', 'mount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const res = JSON.parse(r.stdout)
  assert.equal(res.ok, true)
  assert.equal(res.action, 'mount')
  assert.equal(res.path, '/dev/sdb1')
  assert.equal(res.error, '')
  assert.equal(res.changed, true)
  assert.equal(res.state.mounted, true)
  assert.equal(res.state.mountPath, '/run/media/luke/USB')
  assert.equal(res.drive.mounted, true)
  assert.equal(res.drive.mountPath, '/run/media/luke/USB')
  assert.equal(res.steps.length, 1)
  assert.equal(res.steps[0].command, 'mount')
  assert.equal(res.steps[0].exitCode, 0)
  assert.deepEqual(res.steps[0].argv.slice(1),
    ['mount', '-b', '/dev/sdb1', '--no-user-interaction'])
  assert.deepEqual(fx.calls(), [
    ['mount', '-b', '/dev/sdb1', '--no-user-interaction']
  ])
  assert.equal(fx.calls().flat().includes('--force'), false)
  assert.equal(fx.calls().flat().includes('-f'), false)

  // The next snapshot reports the new mount path from lsblk, not from argv.
  const after = JSON.parse(fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root]).stdout)
  assert.equal(after.devices[0].mountPath, '/run/media/luke/USB')

  // Internal disk, invalid path, missing target and missing device never run udisksctl.
  const before = fx.calls().length
  for (const [cmd, dev] of [
    ['mount', '/dev/nvme0n1p1'],
    ['mount', '/dev/../sda'],
    ['mount', '/dev/sdb1; touch /tmp/pwn'],
    ['mount', '/dev/sdz1'],
    ['mount', '/dev/sdb'],
    ['format', '/dev/sdb1']
  ]) {
    const bad = fx.run(['--action', cmd, '--device', dev,
      '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
    assert.notEqual(bad.status, 0)
    const out = JSON.parse(bad.stdout)
    assert.equal(out.ok, false)
    assert.notEqual(out.error, '')
  }
  assert.equal(fx.calls().length, before)
})

test('mount authentication failure surfaces the real error and leaves device unmounted', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: false })] },
    behavior: {
      'mount:/dev/sdb1': {
        exit: 1,
        stderr: 'Error mounting /dev/sdb1: GDBus.Error:org.freedesktop.UDisks2.Error.NotAuthorized: Not authorized to perform operation (polkit)\n'
      }
    }
  })
  const r = fx.run(['--action', 'mount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.notEqual(r.status, 0)
  const res = JSON.parse(r.stdout)
  assert.equal(res.ok, false)
  assert.match(res.error, /Not authorized to perform operation/)
  assert.equal(res.state.mounted, false)
  assert.equal(res.state.mountPath, '')
  assert.equal(res.drive.mounted, false)
  assert.equal(res.steps[0].exitCode, 1)
  assert.match(res.steps[0].error, /Not authorized/)
  assert.equal(fx.calls().length, 1)

  const snap = JSON.parse(fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root]).stdout)
  assert.equal(snap.devices[0].mounted, false)
  assert.equal(snap.devices[0].mountPath, '')
})

test('unmount reports busy and preserves mount path, then clears it on success', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: true })] },
    behavior: {
      'unmount:/dev/sdb1': { exit: 1, stderr: 'Error unmounting /dev/sdb1: GDBus.Error:org.freedesktop.UDisks2.Error.DeviceBusy: target is busy\n' }
    }
  })
  let r = fx.run(['--action', 'unmount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.notEqual(r.status, 0)
  let res = JSON.parse(r.stdout)
  assert.equal(res.ok, false)
  assert.match(res.error, /target is busy/)
  assert.equal(res.state.mounted, true)
  assert.equal(res.state.mountPath, '/run/media/luke/USB')
  assert.equal(res.drive.mounted, true)
  assert.equal(res.drive.mountPath, '/run/media/luke/USB')

  const st = fx.readState()
  st.behavior['unmount:/dev/sdb1'] = { exit: 0, mounts: { '/dev/sdb1': [] } }
  fx.writeState(st)
  r = fx.run(['--action', 'unmount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.equal(r.status, 0, r.stdout)
  res = JSON.parse(r.stdout)
  assert.equal(res.ok, true)
  assert.equal(res.state.mounted, false)
  assert.equal(res.state.mountPath, '')
  assert.equal(res.drive.mounted, false)
  assert.equal(res.drive.mountPath, '')
  assert.deepEqual(fx.calls(), [
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction'],
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction']
  ])

  // Already unmounted: refuse without running another command.
  r = fx.run(['--action', 'unmount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.notEqual(r.status, 0)
  assert.equal(JSON.parse(r.stdout).ok, false)
  assert.equal(fx.calls().length, 2)
})

test('eject refuses a busy partition, does not power off, and preserves the row with error', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: true })] },
    behavior: {
      'unmount:/dev/sdb1': { exit: 1, stderr: 'Error unmounting /dev/sdb1: target is busy\n' }
    }
  })
  const r = fx.run(['--action', 'eject', '--device', '/dev/sdb',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.notEqual(r.status, 0)
  const res = JSON.parse(r.stdout)
  assert.equal(res.ok, false)
  assert.equal(res.action, 'eject')
  assert.match(res.error, /busy/)
  assert.equal(res.steps.length, 1)
  assert.equal(res.steps[0].command, 'unmount')
  assert.equal(res.steps[0].exitCode, 1)
  assert.equal(res.drive.path, '/dev/sdb')
  assert.equal(res.drive.mounted, true)
  assert.equal(res.drive.mountPath, '/run/media/luke/USB')
  assert.equal(res.state.mounted, true)
  assert.equal(res.state.mountPath, '/run/media/luke/USB')
  assert.deepEqual(fx.calls(), [
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction']
  ])
  assert.equal(fx.calls().flat().includes('power-off'), false)

  const snap = JSON.parse(fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root]).stdout)
  assert.equal(snap.devices.length, 1)
  assert.equal(snap.devices[0].mountPath, '/run/media/luke/USB')
})

test('eject unmounts every mount point, verifies, then powers off the whole disk', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: true, secondMounted: true })] },
    behavior: {
      'unmount:/dev/sdb1': { exit: 0, mounts: { '/dev/sdb1': [] } },
      'unmount:/dev/sdb2': { exit: 0, mounts: { '/dev/sdb2': [] } },
      'power-off:/dev/sdb': { exit: 0, remove: '/dev/sdb' }
    }
  })
  const r = fx.run(['--action', 'eject', '--device', '/dev/sdb',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const res = JSON.parse(r.stdout)
  assert.equal(res.ok, true)
  assert.equal(res.changed, true)
  assert.equal(res.present, false)
  assert.equal(res.drive, null)
  assert.equal(res.error, '')
  assert.deepEqual(res.steps.map(s => s.command), ['unmount', 'unmount', 'power-off'])
  assert.deepEqual(res.steps.map(s => s.argv.slice(1)), [
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction'],
    ['unmount', '-b', '/dev/sdb2', '--no-user-interaction'],
    ['power-off', '-b', '/dev/sdb', '--no-user-interaction']
  ])
  assert.deepEqual(fx.calls(), [
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction'],
    ['unmount', '-b', '/dev/sdb2', '--no-user-interaction'],
    ['power-off', '-b', '/dev/sdb', '--no-user-interaction']
  ])
  for (const argv of fx.calls()) {
    assert.equal(argv.includes('-f'), false)
    assert.equal(argv.includes('--force'), false)
    assert.equal(argv[1], '-b')
  }
  const snap = JSON.parse(fx.run(['--once', '--lsblk', fx.lsblk, '--root', fx.root]).stdout)
  assert.deepEqual(snap.devices, [])
})

test('eject never powers off when lsblk still reports a mount or refuses bad targets', t => {
  const stillMounted = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: true })] },
    behavior: {
      // Returns success but the device stays mounted: authoritative re-read wins.
      'unmount:/dev/sdb1': { exit: 0, mounts: { '/dev/sdb1': ['/run/media/luke/USB'] } },
      'power-off:/dev/sdb': { exit: 0, remove: '/dev/sdb' }
    }
  })
  let r = stillMounted.run(['--action', 'eject', '--device', '/dev/sdb',
    '--lsblk', stillMounted.lsblk, '--udisksctl', stillMounted.udisks, '--root', stillMounted.root])
  assert.notEqual(r.status, 0)
  let res = JSON.parse(r.stdout)
  assert.equal(res.ok, false)
  assert.match(res.error, /still mounted/)
  assert.deepEqual(stillMounted.calls(), [
    ['unmount', '-b', '/dev/sdb1', '--no-user-interaction']
  ])

  // Partition path, internal disk and swap are refused with zero commands.
  const fx = makeEnv(t, { lsblk: { blockdevices: [internalDisk(), usbDisk({ mounted: true })] } })
  const before = fx.calls().length
  for (const dev of ['/dev/sdb1', '/dev/nvme0n1', '/dev/sdz']) {
    r = fx.run(['--action', 'eject', '--device', dev,
      '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
    assert.notEqual(r.status, 0)
    assert.equal(JSON.parse(r.stdout).ok, false)
  }
  assert.equal(fx.calls().length, before)

  const swapDrive = usbDisk({ mounted: false })
  swapDrive.children[0].mountpoints = ['[SWAP]']
  const swapped = makeEnv(t, { lsblk: { blockdevices: [swapDrive] } })
  r = swapped.run(['--action', 'eject', '--device', '/dev/sdb',
    '--lsblk', swapped.lsblk, '--udisksctl', swapped.udisks, '--root', swapped.root])
  assert.notEqual(r.status, 0)
  res = JSON.parse(r.stdout)
  assert.equal(res.ok, false)
  assert.match(res.error, /swap/)
  assert.deepEqual(swapped.calls(), [])
})

test('eject of an unmounted drive only powers off, and missing udisksctl is explicit', t => {
  const fx = makeEnv(t, {
    lsblk: { blockdevices: [usbDisk({ mounted: false })] },
    behavior: { 'power-off:/dev/sdb': { exit: 0, remove: '/dev/sdb' } }
  })
  const r = fx.run(['--action', 'eject', '--device', '/dev/sdb',
    '--lsblk', fx.lsblk, '--udisksctl', fx.udisks, '--root', fx.root])
  assert.equal(r.status, 0, r.stdout)
  const res = JSON.parse(r.stdout)
  assert.equal(res.ok, true)
  assert.deepEqual(fx.calls(), [
    ['power-off', '-b', '/dev/sdb', '--no-user-interaction']
  ])

  const missing = path.join(fx.tmp, 'no-such-udisksctl')
  fx.writeState({ lsblk: { blockdevices: [usbDisk({ mounted: false })] } })
  const bad = fx.run(['--action', 'mount', '--device', '/dev/sdb1',
    '--lsblk', fx.lsblk, '--udisksctl', missing, '--root', fx.root])
  assert.notEqual(bad.status, 0)
  const out = JSON.parse(bad.stdout)
  assert.equal(out.ok, false)
  assert.match(out.error, /udisksctl not found/)
})

function startWatch(fx, extraEnv = {}) {
  const child = spawn('python3', [
    helper, '--watch', '--lsblk', fx.lsblk, '--udevadm', fx.udevadm,
    '--udisksctl', fx.udisks, '--root', fx.root, '--debounce-ms', '60'
  ], { env: { ...fx.env, ...extraEnv } })
  const lines = []
  let buffer = ''
  let stderr = ''
  child.stdout.on('data', chunk => {
    buffer += chunk.toString()
    let idx
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 1)
      if (line.trim() !== '') lines.push(line)
    }
  })
  child.stderr.on('data', chunk => { stderr += chunk.toString() })
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })))
  const waitLines = async (n, ms = 5000) => {
    const start = Date.now()
    while (lines.length < n) {
      if (Date.now() - start > ms) throw new Error('timed out waiting for ' + n + ' lines; got ' + lines.length + ' stderr=' + stderr)
      await new Promise(r => setTimeout(r, 20))
    }
    return lines.slice(0, n).map(l => JSON.parse(l))
  }
  const stop = async () => {
    if (child.exitCode === null) child.kill('SIGTERM')
    const result = await Promise.race([
      exited,
      new Promise(resolve => setTimeout(() => resolve(null), 3000))
    ])
    if (result === null) {
      child.kill('SIGKILL')
      await exited
    }
    return result
  }
  return { child, lines, waitLines, stop, stderr: () => stderr }
}

test('watcher emits one coalesced snapshot for partition events, never auto-mounts, and removes on unplug', async t => {
  const inserted = usbDisk({ mounted: false })
  const fx = makeEnv(t, { lsblk: { blockdevices: [internalDisk()] }, insert: inserted })
  const watch = startWatch(fx)
  t.after(() => watch.stop())
  const snaps = await watch.waitLines(2, 6000)
  assert.equal(snaps[0].ok, true)
  assert.deepEqual(snaps[0].devices, [])
  assert.equal(snaps[1].ok, true)
  assert.equal(snaps[1].devices.length, 1, 'three partition udev events coalesce to one drive row')
  assert.equal(snaps[1].devices[0].path, '/dev/sdb')
  assert.equal(snaps[1].devices[0].partitions.length, 2)
  assert.equal(snaps[1].devices[0].mounted, false)
  assert.equal(snaps[1].devices[0].mountPath, '')

  const removed = await watch.waitLines(3, 6000)
  assert.equal(removed[2].ok, true)
  assert.deepEqual(removed[2].devices, [], 'removal is reported and stale mount paths are gone')
  await new Promise(r => setTimeout(r, 250))
  assert.equal(watch.lines.length, 3, 'no extra snapshots for coalesced or unchanged events')
  assert.deepEqual(fx.calls(), [], 'watcher never mounts or runs any udisksctl action')
  await watch.stop()
})

test('watcher fails explicitly when udevadm is unavailable and runs no actions', t => {
  const fx = makeEnv(t, { lsblk: { blockdevices: [] } })
  const missing = path.join(fx.tmp, 'no-such-udevadm')
  const r = fx.run(['--watch', '--lsblk', fx.lsblk, '--udevadm', missing,
    '--udisksctl', fx.udisks, '--root', fx.root])
  assert.notEqual(r.status, 0)
  const line = r.stdout.trim().split('\n')[0]
  const snap = JSON.parse(line)
  assert.equal(snap.ok, false)
  assert.match(snap.error, /udevadm not found/)
  assert.deepEqual(fx.calls(), [])
})
