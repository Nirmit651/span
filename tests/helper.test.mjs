import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
const executable = process.platform === 'win32' ? 'dist/input.exe' : 'dist/input'
test('display checks leave the desktop unchanged', { skip: !existsSync(executable) }, () => {
  const windows = process.platform === 'win32'
  const result = spawnSync(executable, [], {
    input: windows
      ? 'displaystatus\n'
      : 'target 0 0 0 800 600\ndisplaypark 0 0\ndisplaypark 5 1\ndisplaypark 1 7 trailing\nreset\n',
    encoding: 'utf8',
    timeout: 3000,
  })
  assert.equal(result.status, 0)
  const lines = result.stdout.trim().split(/\r?\n/).slice(1)
  if (windows) {
    const probe = spawnSync(executable, ['--display-status'], { encoding: 'utf8', timeout: 3000 })
    assert.equal(probe.status, 0)
    assert.match(probe.stdout.trim(), /^(unavailable|in-use|disconnected)$/)
    assert.deepEqual(lines, ['displaystatus ' + probe.stdout.trim()])
  } else assert.deepEqual(lines, ['parkfailed', 'parkfailed', 'parkfailed'])
})
test('native session acknowledges shutdown after reset', { skip: !existsSync(executable) }, () => {
  const result = spawnSync(executable, [], {
    input: 'reset\nidle\n',
    encoding: 'utf8',
    timeout: 3000,
  })
  assert.equal(result.status, 0)
  assert.match(result.stdout, /^(available|permission)\r?\nidle\r?\n$/)
})
test(
  'native helper rejects invalid geometry and exits at EOF without input',
  { skip: !existsSync(executable) },
  () => {
    const r = spawnSync(executable, [], {
      input: 'target 0 0 0 0 0\nmove 0 0 0\nkey 0 1\nresize 800 600\nrestore 50 70\nreset\n',
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(r.status, 0)
    assert.match(
      r.stdout,
      /^(available|permission)\r?\nblocked\r?\nblocked key\r?\nresizefailed\r?\nrestorefailed\r?\n$/,
    )
  },
)

import { resolve } from 'node:path'
test(
  'hosted Windows tracks native motion across a recenter and injects a hover without clicking',
  { skip: process.env.GITHUB_ACTIONS !== 'true' || process.platform !== 'win32' },
  () => {
    const result = spawnSync(executable, [], {
      input: [
        'track 2 300 300 100 100',
        'warp 350 300',
        'sample 2',
        'warp 410 300',
        'sample 2',
        'sample 2',
        'target 0 0 0 801 601',
        'move 0.25 0.5 0',
        'probe',
        'reset',
        '',
      ].join('\n'),
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0, result.stderr)
    const lines = result.stdout.trim().split(/\r?\n/)
    assert.deepEqual(lines.slice(1, 5), [
      'motion 2 0 0',
      'motion 2 50 0',
      'motion 2 60 0 1',
      'motion 2 0 0',
    ])
    assert.match(lines[5], /^probe 200 300 0 /)
  },
)

test(
  'Native helper refuses parking without a selected window and tolerates repeated returns',
  {
    skip: !existsSync(executable),
  },
  () => {
    const result = spawnSync(executable, [], {
      input: 'target 0 0 0 800 600\npark\nunpark\nunpark\nreset\n',
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0)
    assert.match(result.stdout, /^(available|permission)\r?\nparkfailed\r?\n$/)
  },
)
test(
  'hosted disposable OS clipboard can exchange file URLs or CF_HDROP',
  { skip: process.env.GITHUB_ACTIONS !== 'true' },
  () => {
    const file = resolve('ui', 'fixture.html')
    const r = spawnSync(executable, [], {
      input: 'copyfiles ' + Buffer.from(file).toString('hex') + '\nreadfiles\n',
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.equal(r.status, 0)
    assert.match(r.stdout, /copied\r?\nfiles /)
    assert.equal(Buffer.from(r.stdout.trim().split('files ')[1], 'hex').toString(), file)
  },
)

test(
  'hosted file receipt copies once and preserves a newer native clipboard selection',
  { skip: process.env.GITHUB_ACTIONS !== 'true', timeout: 15000 },
  async (t) => {
    const file = Buffer.from(resolve('ui', 'fixture.html')).toString('hex')
    const other = Buffer.from(resolve('ui', 'desk.html')).toString('hex')
    // Keep both owners alive and check the second selection before and after the guarded copy.
    async function start() {
      const helper = spawn(executable, [], { timeout: 12000 })
      t.after(() => helper.stdin.end())
      const lines = createInterface({ input: helper.stdout })[Symbol.asyncIterator]()
      assert.match((await lines.next()).value, /^(available|permission)$/)
      return async (command) => {
        helper.stdin.write(command + '\n')
        return (await lines.next()).value
      }
    }
    const receiver = await start()
    const local = await start()
    assert.equal(await receiver('markfiles 1\ncopyif 1 ' + file), 'copied')
    assert.equal(await receiver('markfiles 2\nreadfiles'), 'files ' + file)
    assert.equal(await local('copyfiles ' + other), 'copied')
    assert.equal(await local('readfiles'), 'files ' + other)
    assert.equal(await receiver('copyif 2 ' + file), 'copyskipped')
    assert.equal(await local('readfiles'), 'files ' + other)
    assert.equal(await receiver('readfiles'), 'files ' + other)
  },
)
test(
  'helper cancels pending clicks on reset, target change and focus loss',
  {
    skip: process.platform !== 'darwin',
  },
  () => {
    const check = 'dist/check-release'
    const build = spawnSync('clang++', ['-std=c++20', 'tests/helper-release.cpp', '-o', check], {
      encoding: 'utf8',
    })
    assert.equal(build.status, 0, build.stderr)
    const run = spawnSync(check, [], { encoding: 'utf8', timeout: 3000 })
    assert.equal(run.status, 0, run.stderr)
  },
)
test(
  'native app audio refuses an invalid source without emitting samples',
  { skip: !existsSync(executable) },
  () => {
    const r = spawnSync(executable, ['--app-audio', '0'], { timeout: 3000 })
    assert.equal(r.status, 2)
    assert.equal(r.stdout.length, 0)
  },
)
test(
  'helper reports clipboard revision only, tagged to the requesting session',
  { skip: !existsSync(executable) },
  () => {
    const result = spawnSync(executable, [], {
      input: 'clipversion 123\nclipversion 125\n',
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0)
    assert.match(
      result.stdout,
      /^(available|permission)\r?\nclipversion 123 [0-9]+\r?\nclipversion 125 [0-9]+\r?\n$/,
    )
  },
)
