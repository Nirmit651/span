import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
const executable = process.platform === 'win32' ? 'dist/input.exe' : 'dist/input'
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
  'Mac helper refuses parking without a selected window and tolerates repeated returns',
  {
    skip: process.platform !== 'darwin' || !existsSync(executable),
  },
  () => {
    const result = spawnSync(executable, [], {
      input: 'target 0 0 0 800 600\npark\nunpark\nunpark\nreset\n',
      encoding: 'utf8',
      timeout: 3000,
    })
    assert.equal(result.status, 0)
    assert.match(result.stdout, /^(available|permission)\nparkfailed\n$/)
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
