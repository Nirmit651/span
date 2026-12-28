// Explicit Mac hardware check only. Select a disposable source by its exact ID.
// Never choose the first available window or send any pixels off this computer.
import { testBrowser } from './playback-browser.ts'
import assert from 'node:assert/strict'
import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { sources, resources } from '../src/media.ts'
import { tabBridge } from '../src/tab-audio.ts'
import { availableSession, type windowSession } from '../src/window-session.ts'

type Session = ReturnType<typeof windowSession>
export async function checkPlayback(
  sender: Session,
  receiver: Session,
  second: Session,
  secondViewer: Session,
  extra: { sender: Session; viewer: Session }[],
) {
  sender.control.warn = (msg) => console.log('Placement', msg)
  const before = screen.getAllDisplays()
  const control = sender.control
  const trial = control.playback
  const name = process.argv.find((v) => v.startsWith('--browser='))?.slice(10)
  const other = name ? testBrowser(name) : undefined
  const original = other
    ? undefined
    : new BrowserWindow({
        width: 760,
        height: 500,
        show: false,
        skipTaskbar: true,
        webPreferences: { sandbox: true, backgroundThrottling: true },
      })
  if (original) {
    original.webContents.setAudioMuted(true)
    await original.loadFile(join(__dirname, '../scripts/browser-test.html'))
    original.showInactive()
    await wait(500)
  }
  const id = original?.getMediaSourceId().split(':')[1]
  let source
  for (let i = 0; i < 40 && !source; i++) {
    if (i === 5) original?.show()
    await wait(200)
    source = (await sources()).find((s) =>
      other
        ? s.name.includes(other.title)
        : s.id.split(':')[1] === id && s.name.includes('Span browser playback test'),
    )
  }
  if (!source && other) {
    const testNames = (await sources()).filter((s) => s.name.includes(other.title))
    console.log(name, other.status(), 'fixture title matches', testNames.length)
    await other.stop()
  }
  assert.ok(source, 'Disposable test window unavailable')
  const home = original?.getBounds()
  const until = async (name: string, test: () => boolean) => {
    for (let i = 0; i < 150; i++) {
      if (test()) return
      await wait(80)
    }
    throw Error('Timed out: ' + name + ' phase=' + trial.phase)
  }
  try {
    const auto = process.argv.includes('--auto-drop')
    if (auto) {
      control.start()
      await until('input helper', () => control.available)
      const origin = home ?? { x: before[0].workArea.x + 50, y: before[0].workArea.y + 70 }
      sender.share(
        source,
        {},
        { id: Number(source.id.split(':')[1]), origin, along: 0.5 },
        'playback',
      )
      assert.equal(trial.phase, 'starting')
    } else sender.share(source, {})
    await until('capture', () => Number((receiver.metrics as { frames?: number }).frames) > 4)
    assert.ok(control.available, 'Test helper needs Accessibility')
    if (name && name !== 'webkit')
      assert.ok(sender.snapshot().canMoveSound, 'Browser owner did not match shared window')
    resources()
    const sample = async (label: string, viewer = receiver) => {
      const results = await viewer.video!.wc.executeJavaScript(`new Promise(resolve=>{
        const v=document.querySelector('video'), canvas=document.createElement('canvas')
        canvas.width=96; canvas.height=1
        const ctx=canvas.getContext('2d',{willReadFrequently:true})
        const columns=new Set()
        let frames=0, last=performance.now(), peak=0, previous=-1
        function observe(t){
          frames++
          ctx.drawImage(v,0,0.3*v.videoHeight,v.videoWidth,1,0,0,96,1)
          const row=ctx.getImageData(0,0,96,1).data
          for(let i=0;i<96;i++){
            if(row[i*4+1]>178&&row[i*4]<125){
              columns.add(i)
              if(previous!==i){
                peak=Math.max(peak,t-last)
                last=t
                previous=i
              }
              break
            }
          }
          token=v.requestVideoFrameCallback(observe)
        }
        let token=v.requestVideoFrameCallback(observe)
        setTimeout(()=>{v.cancelVideoFrameCallback(token)
          resolve({frames,columns:columns.size,maxStillMs:Math.round(Math.max(peak,performance.now()-last))})
        },3000)
      })`)
      const { fps, mbps, size } = viewer.metrics as Record<string, unknown>
      console.log(label, results, { fps, mbps, size })
      if (label !== 'Original')
        assert.ok(results.columns >= 15 && results.maxStillMs < 1000, 'Frozen decoded video')
    }
    let child: ChildProcessWithoutNullStreams | undefined
    if (!auto) {
      await sample('Original')
      control.write('park')
      await until('initial corner placement', () => control.parked)
      trial.start(
        before,
        () => (child = spawn(join(__dirname, 'playback-display'), ['--temporary'])),
      )
    }
    await until('placement', () => trial.phase === 'playing')
    const attached = screen.getAllDisplays()
    const owned = attached.find((d) => !trial.physical(d))
    assert.ok(owned && trial.expected(attached))
    if (original) assert.equal(screen.getDisplayMatching(original.getBounds()).id, owned.id)
    console.log('Temporary screen', owned.bounds, owned.scaleFactor)
    await sample('Extended')
    const pointerTest = process.argv.includes('--pointer')
    const hidden = () =>
      screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id === owned.id
    if (pointerTest) {
      const home = screen.getCursorScreenPoint()
      assert.ok(!hidden())
      try {
        for (const offset of [2, 300]) {
          await wait(150)
          const start = Date.now()
          // Enter without a viewer event. No input helper has borrowed the cursor.
          control.warp({ x: owned.bounds.x + offset, y: owned.bounds.y + offset })
          while (!hidden() && Date.now() - start < 300) await wait(5)
          assert.ok(hidden(), 'Could not reproduce entry into the temporary display')
          while (hidden() && Date.now() - start < 800) await wait(10)
          assert.ok(!hidden(), 'Pointer stranded on temporary display')
          const p = screen.getCursorScreenPoint()
          assert.ok(Math.hypot(home.x - p.x, home.y - p.y) <= 16, 'Lost original pointer position')
          console.log('Pointer returned without a click after', Date.now() - start, 'ms')
        }
      } finally {
        if (hidden()) control.warp(home)
      }
    }
    if (process.argv.includes('--two')) {
      assert.ok(other && auto && name !== 'webkit')
      console.log('One stream, local sender and receiver', resources())
      assert.equal(availableSession([sender, second]), second)
      const label = other.openVideo(2)
      let source2
      for (let i = 0; i < 40 && !source2; i++) {
        await wait(150)
        source2 = (await sources()).find((s) => s.name.includes(label))
      }
      assert.ok(source2 && source2.id !== source.id, 'Second browser window unavailable')
      const origin = { x: before[0].workArea.x + 150, y: before[0].workArea.y + 110 }
      second.share(
        source2,
        { input: true },
        { id: Number(source2.id.split(':')[1]), origin, along: 0.5 },
        'playback',
      )
      await until(
        'second placement',
        () =>
          second.control.playback.phase === 'playing' &&
          Number((secondViewer.metrics as { frames?: number }).frames) > 5,
      )
      assert.equal(second.snapshot().canMoveSound, true)
      assert.equal(availableSession([sender, second]), undefined)
      assert.equal(screen.getAllDisplays().length, before.length + 1)
      assert.ok(trial.expected(screen.getAllDisplays()))
      await Promise.all([sample('First video'), sample('Second video', secondViewer)])
      console.log('Two streams, local senders and receivers', resources())
      if (process.argv.includes('--five')) {
        assert.equal(extra.length, 3)
        for (const [i, pair] of extra.entries()) {
          const title = other.openVideo(i + 3)
          let item
          for (let j = 0; j < 40 && !item; j++) {
            await wait(150)
            item = (await sources()).find((s) => s.name.includes(title))
          }
          assert.ok(item, 'Additional browser window unavailable')
          pair.sender.control.warn = (message) => console.log('Placement', message)
          pair.sender.share(
            item,
            { input: true },
            { id: Number(item.id.split(':')[1]), origin, along: 0.5 },
            'playback',
          )
          await until(
            title,
            () =>
              pair.sender.control.playback.phase === 'playing' &&
              Number((pair.viewer.metrics as { frames?: number }).frames) > 5,
          )
        }
        assert.equal(screen.getAllDisplays().length, before.length + 1)
        assert.ok(trial.expected(screen.getAllDisplays()))
        await Promise.all(
          [receiver, secondViewer, ...extra.map((p) => p.viewer)].map((v, i) =>
            sample('Concurrent ' + (i + 1), v),
          ),
        )
        console.log('Five streams, local senders and receivers', resources())
        assert.deepEqual(
          screen.getAllDisplays().find((d) => d.id === owned.id)?.bounds,
          owned.bounds,
        )
        for (const [session, item] of [
          [sender, source],
          [extra[2].sender, undefined],
        ] as const) {
          for (const type of ['down', 'up'] as const)
            session.control.input({ type, x: 0.5, y: 0.45, button: 0 })
          await wait(800)
          const all = await sources()
          const title = item
            ? all.find((s) => s.id === item.id)?.name
            : all.find((s) => s.name.includes('Video5 ' + other.title.slice(5)))?.name
          assert.ok(
            title?.includes('Paused · Clicks 1 · Space 0'),
            'Click did not reach the overlapping window',
          )
          for (const type of ['down', 'up'] as const)
            session.control.input({ type, x: 0.5, y: 0.45, button: 0 })
          await wait(800)
        }
        await Promise.all(
          [receiver, secondViewer, ...extra.map((p) => p.viewer)].map((v, i) =>
            sample('After focus ' + (i + 1), v),
          ),
        )
        for (const pair of extra) pair.viewer.finish()
        await until('return additional windows', () =>
          extra.every((p) => !p.sender.video && !p.sender.control.playback.phase),
        )
      }
      const first = process.argv.includes('--return-first')
      if (first) {
        for (const clicks of [1, 2]) {
          for (const type of ['down', 'up'] as const)
            second.control.input({ type, x: 0.5, y: 0.33, button: 0 })
          await wait(900)
          const windows = await sources()
          const name2 = windows.find((s) => s.id === source2.id)?.name
          assert.ok(
            name2?.includes(
              (clicks === 1 ? 'Paused' : 'Playing') + ' · Clicks ' + clicks + ' · Space 0',
            ),
            'Second video did not respond independently',
          )
          assert.ok(
            windows
              .find((s) => s.id === source!.id)
              ?.name.includes(
                'Playing · Clicks ' + (process.argv.includes('--five') ? 2 : 0) + ' · Space 0',
              ),
          )
        }
        console.log('Verified second video input without changing the first')
      }
      const closing = first ? receiver : secondViewer
      const closingSource = first ? sender : second
      const remaining = first ? secondViewer : receiver
      const remainingSource = first ? second : sender
      const token = remaining.token
      closing.finish()
      await until(
        'independent return',
        () => !closingSource.video && !closingSource.control.playback.phase,
      )
      assert.equal(remaining.token, token)
      assert.equal(availableSession([sender, second]), closingSource)
      assert.equal(remainingSource.control.playback.phase, 'playing')
      assert.ok(screen.getAllDisplays().some((d) => d.id === owned.id))
      await sample('Survivor', remaining)
      if (first) {
        remaining.finish()
        await until(
          'final return',
          () =>
            !remainingSource.video &&
            !remainingSource.control.playback.phase &&
            screen.getAllDisplays().length === before.length,
        )
        console.log('Verified first window returned before second')
        return
      }
    }
    if (other && name !== 'webkit' && process.argv.includes('--chooser')) {
      const results: boolean[] = []
      let panelTag = ''
      control.chooserResult = (visible) => results.push(visible)
      const close = tabBridge(
        __dirname,
        other.openChooser,
        () => assert.fail('No audio permission requested'),
        () => assert.fail('Unexpected chooser shutdown'),
        (tag) => {
          panelTag = tag
          const request = 'chooser ' + source!.id.split(':')[1] + ' '
          control.write(request + '0000000000000000')
          control.write(request + tag)
        },
      )
      try {
        await until('chooser on physical display', () => results.length === 2)
        assert.deepEqual(results, [false, true])
        await sample('Chooser visible')
        const panels = (await sources()).filter((s) => s.name.includes(panelTag))
        assert.equal(panels.length, 1)
        const request = source.id.split(':')[1] + ' ' + panelTag
        const monitor = second.control
        monitor.start()
        monitor.target(Number(panels[0].id.split(':')[1]))
        let visibility = ''
        monitor.sourceStatus = (_, status) => {
          if (visibility !== status) console.log('Chooser visibility', status)
          visibility = status
        }
        const expect = (state: string) =>
          until('chooser ' + state, () => {
            monitor.write('source 1')
            return visibility === state
          })
        await expect('visible')
        control.write('minimizeChooser ' + request)
        await expect('hidden')
        control.write('chooser ' + request)
        await expect('visible')
        await until('chooser restored', () => results.length === 3)
        assert.equal(results[2], true)
        console.log('Verified minimizing and reopening only the tagged sound picker')
      } finally {
        close()
      }
      for (let i = 0; i < 30; i++) {
        await wait(100)
        if (!(await sources()).some((s) => s.name.includes(panelTag))) break
        assert.ok(i < 29, 'Last return left the tab sound panel open')
      }
      console.log('Verified compact chooser cleanup after final return')
    }
    if (process.argv.includes('--crash-display')) {
      assert.ok(original && child)
      child.kill('SIGKILL')
      await until(
        'display crash recovery',
        () => !trial.phase && !control.parked && screen.getAllDisplays().length === before.length,
      )
      await wait(600)
      assert.deepEqual(original.getBounds(), home)
      assert.ok(sender.video && receiver.video)
      await sample('After recovery')
      console.log('Verified recovery after forced display process exit')
      return
    }
    if (process.argv.includes('--spaces')) {
      const cover = new BrowserWindow({
        x: before[0].workArea.x + 48,
        y: before[0].workArea.y + 48,
        width: 640,
        height: 360,
        show: false,
        backgroundColor: '#0a3730',
        webPreferences: { sandbox: true },
      })
      try {
        await cover.loadURL(
          'data:text/html,' +
            encodeURIComponent(
              '<body style="display:grid;place-items:center;font:24px system-ui;color:white"><div>Span · Checking video while switching desktops</div>',
            ),
        )
        cover.show()
        for (let i = 0; i < 2; i++) {
          cover.setFullScreen(true)
          await until('full screen', () => cover.isFullScreen())
          await sample('Full screen')
          cover.setFullScreen(false)
          await until('leave full screen', () => !cover.isFullScreen())
          await sample('Back on desktop')
        }
      } finally {
        cover.destroy()
      }
    }
    const readStatus = async () => {
      if (original)
        return original.webContents.executeJavaScript(
          "document.querySelector('output').textContent",
        )
      const row = (await sources()).find((s) => s.id === source.id && s.name.includes(other!.title))
      assert.ok(row, 'Lost disposable browser')
      return row.name.match(/(Playing|Paused) · Clicks [0-9]+ · Space [0-9]+/)?.[0]
    }
    const previousClicks = process.argv.includes('--five') ? 2 : 0
    for (const clicks of [1, 2]) {
      await readStatus()
      const click = { x: 0.5, y: 0.33, button: 0 }
      control.input({ type: 'down', ...click })
      try {
        if (pointerTest && clicks === 2) {
          await wait(550)
          assert.ok(hidden(), 'Pointer returned mid-press')
        }
      } finally {
        control.input({ type: 'up', ...click })
      }
      await wait(1000)
      const result = await readStatus()
      console.log('Browser response', result)
      assert.equal(
        result,
        (clicks === 1 ? 'Paused' : 'Playing') +
          ' · Clicks ' +
          (clicks + previousClicks) +
          ' · Space 0',
      )
      assert.ok(!hidden(), 'Mouse left on temporary display')
      if (original) assert.equal(screen.getDisplayMatching(original.getBounds()).id, owned.id)
    }
    if (pointerTest && name === 'chrome') {
      let stolen = 0
      for (let i = 0; i < 24; i++) {
        control.input({ type: 'move', x: 0.35 + i * 0.01, y: 0.5, button: 0 })
        await wait(20)
        if (hidden()) stolen++
      }
      const row = (await sources()).find((s) => s.id === source.id)
      assert.ok(row?.name.includes('Hover'), 'Chrome did not receive hover')
      assert.equal(stolen, 0, 'Hover took the Mac pointer')
      console.log('Chrome received hover while the pointer stayed local')
    }
    for (const down of [true, false]) control.input({ type: 'key', code: 'Space', down })
    await wait(1000)
    const text = await readStatus()
    console.log('Keyboard', text)
    assert.equal(text, 'Paused · Clicks ' + (previousClicks + 2) + ' · Space 1')
    if (process.argv.includes('--switch-off')) {
      trial.stop()
      await until(
        'switch off',
        () => !trial.phase && !control.parked && screen.getAllDisplays().length === before.length,
      )
      assert.ok(sender.video && receiver.video)
      if (original) assert.deepEqual(original.getBounds(), home)
      console.log('Verified switch off without ending the stream')
    }
    receiver.finish()
    await until(
      'return',
      () => !sender.video && !trial.phase && screen.getAllDisplays().length === before.length,
    )
    if (original) assert.deepEqual(original.getBounds(), home)
    for (const d of before)
      assert.deepEqual(screen.getAllDisplays().find((a) => a.id === d.id)?.bounds, d.bounds)
    console.log('Verified viewer return and physical display layout')
  } finally {
    for (const p of extra) p.sender.finish()
    second.finish()
    sender.finish()
    second.control.playback.stop()
    trial.stop()
    await until(
      'cleanup',
      () =>
        !trial.phase &&
        !second.control.playback.phase &&
        extra.every((p) => !p.sender.control.playback.phase),
    )
    original?.destroy()
    await other?.stop()
    for (const p of extra) p.sender.control.stop()
    second.control.stop()
    control.stop()
  }
}
