import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { FileQueue, Transfer } from '../src/files.ts'
import { fileTarget } from '../src/drop.ts'
import { app, BrowserWindow, ipcMain, nativeImage, screen } from 'electron'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { Control } from '../src/edge.ts'
import { sides } from '../src/input.ts'
import { identity, Link } from '../src/link.ts'

if (process.platform === 'darwin' && process.argv.includes('--check-receive'))
  app.setActivationPolicy('prohibited')

// Run the production probe and recognition path without starting discovery or opening a socket.
app
  .whenReady()
  .then(async () => {
    if (process.argv.includes('--receive-local')) return receiveLocal()
    if (process.argv.includes('--check-receive')) {
      await checkReceive()
      return app.exit(0)
    }
    const link = new Link(await identity(), true)
    const control = new Control(link)
    control.warn = (message) => {
      console.error(message)
      app.exit(2)
    }
    if (process.argv.includes('--check-target')) {
      const windows = process.platform === 'win32'
      const target = fileTarget(windows)
      const hint = fileTarget(windows, true)
      const zone = {
        x: Math.round(control.bounds.x + 20),
        y: Math.round(control.bounds.y + 80),
        width: 168,
        height: 84,
      }
      hint.update(zone)
      const { w } = target
      const wc = w.webContents
      if (wc.isLoading()) await once(wc, 'did-stop-loading')
      if (hint.w.webContents.isLoading()) await once(hint.w.webContents, 'did-stop-loading')
      for (let i = 0; i < 3; i++) {
        hint.update(zone)
        await wait(80)
        assert.ok(hint.w.isVisible())
        assert.equal(hint.w.isFocused(), false)
        assert.match(
          await hint.w.webContents.executeJavaScript('document.body.innerText'),
          /Release to share/,
        )
        hint.update()
        assert.ok(!hint.w.isVisible())
      }
      hint.w.destroy()
      assert.equal(target.accepts(wc), false)
      control.fileDrag = true
      control.peerDisplay = { ...control.bounds, scale: 1, side: control.side, alignment: 'full' }
      control.dropZone = target.update
      const { x, y, width, height } = control.bounds
      const sample = (offset: number, down: number) => {
        const dip = { x: x + offset, y: y + Math.floor(height / 2) }
        const p = windows ? screen.dipToScreenPoint(dip) : dip
        // Enable the recognizer only for this sample, never the polling interval.
        link.online = true
        control.detect([p.x, p.y, down, 0, 0, 0, 0, 0])
        link.online = false
      }
      const start = Math.floor(width / 2)
      const edge = windows ? 8 : width - 8
      // Turning dragging off suppresses the whole gesture. When on, the box
      // must be visible before reaching the edge, even on the second drag.
      control.fileDrag = false
      sample(start, 1)
      sample(edge, 1)
      sample(edge, 0)
      assert.equal(w.isVisible(), false)
      control.fileDrag = true
      sample(start, 1)
      sample(windows ? 80 : width - 80, 1)
      assert.ok(target.accepts(wc))
      sample(edge, 1)
      await wait(250)
      assert.ok(target.accepts(wc))
      assert.equal(w.isFocused(), false)
      assert.match(
        await wc.executeJavaScript('document.body.innerText'),
        windows ? /To Mac/ : /To Windows PC/,
      )
      // Renderer feedback only. A synthetic File cannot prove native path delivery.
      assert.deepEqual(
        await wc.executeJavaScript(`(() => {
          const dataTransfer = new DataTransfer()
          const label = () => {
            window.dispatchEvent(new DragEvent('dragover', { dataTransfer, cancelable: true }))
            return document.querySelector('strong').textContent
          }
          dataTransfer.setData('text/plain', 'local test')
          const first = label()
          dataTransfer.items.add(new File(['test'], 'sample.txt'))
          return [first, label()]
        })()`),
        ['Files only', 'Release to offer'],
      )
      sample(edge, 0)
      assert.ok(target.accepts(wc))
      await wait(350)
      assert.equal(target.accepts(wc), false)
      control.busy = () => true
      sample(start, 1)
      sample(edge, 1)
      assert.ok(target.accepts(wc))
      // A browser can supply embedded image bytes with no filesystem path.
      const png = nativeImage
        .createFromPath(join(__dirname, 'span.png'))
        .resize({ width: 8 })
        .toPNG()
      const dropped = once(ipcMain, 'drop', { signal: AbortSignal.timeout(3000) })
      await wc.executeJavaScript(`(() => {
        const dataTransfer = new DataTransfer()
        const bytes = Uint8Array.from(atob('${png.toString('base64')}'), c => c.charCodeAt(0))
        dataTransfer.items.add(new File([bytes], 'embedded.png', {type:'image/png'}))
        window.dispatchEvent(new DragEvent('drop', {dataTransfer, cancelable:true}))
      })()`)
      const [event, paths, image] = await dropped
      assert.ok(target.accepts(event.sender))
      assert.deepEqual(paths, [])
      assert.deepEqual(Buffer.from(image), png)
      sample(start, 1)
      assert.equal(target.accepts(wc), false)
      console.log(
        'Verified file target visibility, release grace period, embedded PNG bytes and immediate cancellation',
      )
      app.exit(0)
      return
    }
    const side = sides.find((s) => process.argv.includes(s))
    if (!side) {
      console.error('Choose an edge, e.g. npm run drag -- right')
      return app.exit(2)
    }
    link.online = true
    control.start()
    let pressed = false
    let responding = false
    const detect = control.detect.bind(control)
    control.detect = (sample) => {
      if (!responding) {
        responding = true
        console.log('Native pointer probe ready')
      }
      if (sample[2] && !pressed) {
        pressed = true
        console.log('Primary button detected')
      }
      detect(sample)
    }
    control.side = side
    setTimeout(() => {
      if (!responding) {
        console.error('No response from the native pointer helper. Rebuild and retry.')
        app.exit(2)
      }
    }, 5000)
    if (process.argv.includes('--edge-only')) {
      // Sample the real seam, but never open the controller or inject input.
      const sample = control.crossing.sample.bind(control.crossing)
      let start: number | undefined
      let hits = 0
      control.crossing.reset(true)
      control.crossing.sample = (atEdge, down, now = performance.now()) => {
        if (!atEdge || down) start = undefined
        else start ??= now
        if (sample(atEdge, down, now)) {
          console.log('Edge recognized after', Math.round(now - start!), 'ms')
          control.crossing.reset(true)
          if (++hits === 3) app.exit(0)
        }
        return false
      }
      control.remote = control.bounds
      control.allow = true
      console.log('Touch the', side, 'edge three times without clicking. No control or network.')
      setTimeout(() => {
        console.error('Timed out after', hits, 'edge entries')
        app.exit(1)
      }, 180000)
      return
    }
    if (process.argv.includes('--files')) {
      const target = fileTarget(process.platform === 'win32')
      let shown = false
      target.w.once('show', () => {
        shown = true
        console.log('File target shown')
      })
      control.fileDrag = true
      control.peerDisplay = { ...control.bounds, scale: 1, side, alignment: 'full' }
      control.dropZone = target.update
      ipcMain.on('drop', ({ sender }, paths) => {
        if (!target.accepts(sender)) return
        if (
          !Array.isArray(paths) ||
          !paths.length ||
          !paths.every((p) => typeof p === 'string' && p.length)
        )
          return app.exit(1)
        console.log('Native file drop received. No files opened or shared.')
        app.exit(0)
      })
      console.log(
        'Drag a disposable file to the',
        side,
        'edge. Wait for Release to offer, then release. No network.',
      )
      setTimeout(() => {
        console.error(
          shown
            ? 'Target appeared but no file reached it. Move inside until Release to offer appears.'
            : pressed
              ? 'No target shown. Start farther from the selected edge of the primary display.'
              : 'No primary button detected. Try a physical mouse or trackpad.',
        )
        app.exit(1)
      }, 300000)
      return
    }
    control.shareDrag = true
    control.offer = () => {
      console.log('Window drop detected. Nothing shared.')
      app.exit(0)
    }
    console.log(
      'Within 30 seconds, drag a disposable window by its title bar to the',
      side,
      'edge of the primary display and release. No capture or remote input.',
    )
    setTimeout(() => {
      console.error(
        pressed
          ? 'No matching window drop. Check snapping and edge selection.'
          : 'No primary button detected. Try a physical mouse or trackpad.',
      )
      app.exit(1)
    }, 30000)
  })
  .catch((error) => {
    console.error(error)
    app.exit(2)
  })

// Exercise real Chromium pointer capture. Intercept the native drag request before OS delivery.
async function checkReceive() {
  // Exercise Control's real layout dispatch, including its reply. No native helper or ports.
  const left = new Control(new Link(await identity(), true))
  const right = new Control(new Link(await identity(), true))
  let frames = 0
  for (const [a, b] of [
    [left, right],
    [right, left],
  ]) {
    a.link.peer = { id: b.link.id, ip: '127.0.0.1', mac: b.link.mac }
    a.link.send = (op, data) => {
      assert.ok(++frames <= 12, 'arrangement update ping-pong')
      b.receive(op, data)
      return true
    }
  }
  left.side = 'bottom'
  left.alignment = 'start'
  left.revision++
  left.advertise()
  assert.equal(right.side, 'top')
  assert.equal(right.alignment, 'start')
  assert.equal(left.peerDisplay?.side, 'top')
  right.side = 'left'
  right.alignment = 'end'
  right.revision++
  right.advertise()
  assert.equal(left.side, 'right')
  assert.equal(left.alignment, 'end')
  assert.equal(right.peerDisplay?.side, 'right')
  assert.equal(frames, 8)

  // Feed synthetic native samples through the real display conversion and
  // synced layout. No system pointer movement, window capture or peer.
  right.link.online = true
  right.shareDrag = true
  right.fileDrag = true
  const sequence: string[] = []
  right.dragHint = (ready) => sequence.push(ready ? 'cue' : 'hide')
  right.offer = (drop) => sequence.push('offer ' + drop.id)
  right.dropZone = (zone) => {
    if (zone) sequence.push('file')
  }
  const area = right.bounds
  const sample = (offset: number, down: boolean, zoomed = false) => {
    const dip = { x: area.x + offset, y: area.y + Math.floor(area.height / 2) }
    const { x, y } = process.platform === 'win32' ? screen.dipToScreenPoint(dip) : dip
    right.detect([
      x,
      y,
      Number(down),
      42,
      x - 100,
      y - 15,
      zoomed ? 900 : 500,
      400,
      Number(zoomed),
      Number(down),
    ])
  }
  if (process.platform === 'win32') sample(250, true, true)
  sample(180, true)
  sample(80, true)
  sample(12, true)
  sample(12, false)
  assert.deepEqual(sequence, ['cue', 'hide', 'offer 42'])

  right.busy = () => true
  right.canOfferWindow = () => true
  // A viewer of the reverse stream is already open. The dragged local
  // title still belongs to the source, not to that viewer.
  right.viewerId = (id) => (id === undefined || id === 99 ? 99 : 0)
  sample(180, true)
  sample(12, true)
  sample(12, false)
  assert.deepEqual(sequence.slice(3), ['cue', 'hide', 'offer 42'])
  const w = new BrowserWindow({
    width: 720,
    height: 728,
    show: false,
    webPreferences: {
      preload: __dirname + '/preload.cjs',
      offscreen: true,
      backgroundThrottling: false,
    },
  })
  const wc = w.webContents
  const ops: string[] = []
  const note = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent, op: string, n: any) => {
    if (event.sender === wc && op !== 'ready') ops.push(op + ' ' + (n?.session ?? n))
  }
  ipcMain.handle('call', note)
  ipcMain.on('send', note)
  await w.loadFile(__dirname + '/desk.html')
  // Keep desktop input outside this test. Focus only the offscreen test document.
  wc.debugger.attach()
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
  // Record only the disposable page's event types, never desktop coordinates.
  await wc.executeJavaScript(`window.trace=[]
    for(const type of ['pointerdown','pointermove','pointerup','lostpointercapture'])
      document.addEventListener(type,e=>window.trace.push([type,e.target.id,e.buttons,e.target.hasPointerCapture(e.pointerId)]))
  `)
  assert.ok(
    await wc.executeJavaScript('document.hasFocus()'),
    'Disposable workspace did not receive focus',
  )
  await wc.executeJavaScript(
    "document.querySelector('#workspace').hidden=document.querySelector('#linked').hidden=false",
  )
  const update = async (offerNumber: number, mode: string) => {
    wc.send('update', 'transfer', [
      {
        mode,
        offerNumber,
        count: 1,
        name: 'Disposable.txt',
        done: 0,
        total: 10,
      },
    ])
    // Synchronize with the rendered offer even on a slow or scaled desktop.
    await wc.executeJavaScript(
      `new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))`,
    )
  }
  async function press(selector = '#out') {
    const { x, y } = await wc.executeJavaScript(`(() => {
      const out=document.querySelector(${JSON.stringify(selector)})
      out.scrollIntoView({block:'center'})
      const r=out.getBoundingClientRect()
      const x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2)
      if(!out.contains(document.elementFromPoint(x,y))) throw Error('Drag target not visible')
      return {x,y}
    })()`)
    const mouse = async (type: 'mouseMove' | 'mouseDown' | 'mouseUp', dx: number) => {
      await wc.debugger.sendCommand('Input.dispatchMouseEvent', {
        type: { mouseDown: 'mousePressed', mouseUp: 'mouseReleased', mouseMove: 'mouseMoved' }[
          type
        ],
        x: x + dx,
        y,
        button: 'left',
        buttons: type === 'mouseUp' ? 0 : 1,
        clickCount: type === 'mouseMove' ? 0 : 1,
      })
      await wc.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))')
    }
    await mouse('mouseDown', 0)
    await mouse('mouseMove', 1)
    assert.deepEqual(ops, [])
    return mouse
  }
  async function drag(n: number) {
    await update(n, 'offer')
    const mouse = await press()
    await mouse('mouseMove', -9)
    if (!ops.length) console.log('Test events', await wc.executeJavaScript('window.trace'))
    assert.deepEqual(ops.splice(0), ['accept ' + n])
    await update(n, 'receive')
    return mouse
  }
  const first = await drag(1)
  await update(1, 'ready')
  assert.deepEqual(ops, [])
  await first('mouseMove', -15)
  await first('mouseMove', -25)
  await first('mouseUp', -25)
  assert.deepEqual(ops.splice(0), ['out 1'])
  const early = await drag(2)
  await early('mouseUp', -10)
  await update(2, 'ready')
  assert.equal(await wc.executeJavaScript("document.querySelector('#out').textContent"), 'Drag out')
  const stale = await drag(3)
  await update(4, 'offer')
  await stale('mouseMove', -15)
  await stale('mouseUp', -15)
  assert.deepEqual(ops, [])
  const esc = await drag(5)
  for (const type of ['keyDown', 'keyUp'])
    await wc.debugger.sendCommand('Input.dispatchKeyEvent', {
      type,
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    })
  await esc('mouseUp', -12)
  assert.deepEqual(ops.splice(0), ['cancel 5'])
  await update(6, 'offer')
  await wc.executeJavaScript("document.getElementById('receiveCopy').click()")
  assert.deepEqual(ops.splice(0), ['receiveCopy 6'])
  await update(6, 'ready')
  assert.ok(
    await wc.executeJavaScript(
      "document.getElementById('receiveCopy').hidden && !document.getElementById('copyFiles').hidden",
    ),
  )
  const rows = [
    'Document.txt',
    'A very long file name with spaces and additional descriptive words.png',
    'Project folder',
  ].map((name, i) => ({
    mode: 'ready',
    name,
    offerNumber: 10 + i,
    count: 1,
    total: 1250000,
    done: 1250000,
  }))
  const desktop = {
    online: true,
    mac: true,
    playbackBuild: true,
    enabled: true,
    peer: { mac: false, ip: '127.0.0.1' },
    peers: [],
    local: [],
    displays: [{ id: 1, width: 1440, height: 900, scale: 2 }],
    display: 1,
    side: 'right',
    alignment: 'full',
    peerDisplay: { width: 1920, height: 1080, scale: 1, side: 'left', alignment: 'full' },
    shortcut: true,
    access: true,
    drag: true,
    control: true,
    edgeReady: true,
    directDrag: true,
  }
  const painted = () =>
    wc.executeJavaScript(
      'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))',
    )
  wc.send('update', 'state', { ...desktop, build: '1234567' })
  await painted()
  assert.ok(await wc.executeJavaScript("!document.querySelector('#mismatch').hidden"))
  wc.send('update', 'state', {
    ...desktop,
    build: '1234567',
    peer: { ...desktop.peer, build: '1234567' },
  })
  await painted()
  assert.ok(
    await wc.executeJavaScript(
      "document.querySelector('#mismatch').hidden && document.querySelector('#sendLink').offsetWidth>0",
    ),
  )
  assert.ok(
    await wc.executeJavaScript(`(() => {
    document.querySelector('#settings').click()
    const toggle = document.querySelector('#preferences #fileDrag')
    if (!toggle?.offsetWidth || !toggle.checked || document.querySelector('#filePicker #fileDrag')) return false
    toggle.click()
    document.querySelector('#preferences').close()
    return !toggle.checked
  })()`),
  )
  assert.deepEqual(ops.splice(0), ['fileDrag false'])
  assert.ok(
    await wc.executeJavaScript(`(() => {
    document.querySelector('#settings').click()
    const auto = document.querySelector('#preferences[open] #playback')
    if (!auto?.checked || auto.disabled || !auto.offsetWidth || !document.querySelector('#moveAsideOnDropRow').hidden) return false
    auto.click()
    return true
  })()`),
  )
  assert.deepEqual(ops.splice(0), ['playbackOnDrop '])
  wc.send('update', 'state', { ...desktop, playbackOnDrop: false })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`(() => {
    const placement = document.querySelector('#preferences[open] #moveAsideOnDrop')
    if (placement?.value !== 'aside' || !placement.offsetWidth || document.querySelector('#playback').checked) return false
    placement.value = 'visible'
    placement.dispatchEvent(new Event('change'))
    document.querySelector('#preferences').close()
    return !document.querySelector('#picker :is(#playback, #park, #moveAsideOnDrop)')
  })()`),
  )
  assert.deepEqual(ops.splice(0), ['moveAsideOnDrop false'])
  wc.send('update', 'state', {
    ...desktop,
    fileDrag: false,
    playbackOnDrop: false,
    moveAsideOnDrop: false,
  })
  await painted()
  assert.equal(
    await wc.executeJavaScript("document.querySelector('#moveAsideOnDrop').value"),
    'visible',
  )
  assert.equal(await wc.executeJavaScript("document.querySelector('#fileDrag').checked"), false)
  // Chromium creates real File objects from these disposable paths. This crosses
  // the preload boundary instead of replacing it with a renderer mock.
  const root = mkdtempSync(join(tmpdir(), 'span-check-'))
  const inbox = new FileQueue(() => true)
  const outbox = new FileQueue((_op, data) => inbox.receive(data))
  const dropped = (e: Electron.IpcMainEvent, paths: string[]) => {
    if (e.sender !== wc) return
    outbox.offer(paths)
    wc.send('update', 'transfer', inbox.state())
  }
  ipcMain.on('drop', dropped)
  try {
    const items = Array.from({ length: 20 }, (_, i) => join(root, 'Disposable ' + i + '.txt'))
    items.forEach((p, i) => writeFileSync(p, String(i)))
    const gesture = async (files: string[], count: number) => {
      for (const type of ['dragEnter', 'dragOver', 'drop'])
        await wc.debugger.sendCommand('Input.dispatchDragEvent', {
          type,
          x: 120,
          y: 145,
          data: { items: [], files, dragOperationsMask: 1 },
        })
      for (let i = 0; i < 40 && inbox.state().length < count; i++) await wait(25)
      await painted()
      assert.equal(inbox.state().length, count)
      assert.equal(
        await wc.executeJavaScript("document.querySelectorAll('.fileRow').length"),
        count,
      )
    }
    await wc.executeJavaScript("document.querySelector('#sendFiles').click()")
    await gesture(items, 20)
    await gesture([items[12]], 21)
    assert.equal(
      await wc.executeJavaScript(
        "document.getElementById('fileRows').scrollHeight>document.getElementById('fileRows').clientHeight",
      ),
      true,
    )
    console.log('Verified 20 individual file drops, scrolling and a repeated offer')
  } finally {
    ipcMain.removeListener('drop', dropped)
    inbox.reset()
    outbox.reset()
    rmSync(root, { recursive: true, force: true })
  }
  wc.send('update', 'transfer', rows)
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    !document.querySelector('#sendFiles').hidden &&
    document.querySelectorAll('.fileRow').length===3 &&
    document.querySelector('#copyFiles').textContent==='Copy all' &&
    document.querySelector('#out').textContent==='Drag all'
  `),
  )
  await wc.executeJavaScript(`
    window.chooseFile=(i,options={})=>document.querySelectorAll('.fileName')[i].dispatchEvent(new MouseEvent('click',{bubbles:true,...options}))
    chooseFile(0)
    chooseFile(2,{shiftKey:true})
    chooseFile(1,{ctrlKey:true})
    document.querySelector('#copyFiles').click()
  `)
  assert.deepEqual(ops.splice(0), ['copyFiles 10,12'])
  if (process.argv.includes('--preview')) {
    await wc.executeJavaScript('window.scrollTo(0,0)')
    await painted()
    const fs = await import('node:fs')
    fs.writeFileSync(join(__dirname, 'queue-preview.png'), (await wc.capturePage()).toPNG())
  }
  wc.send('update', 'transfer', [...rows, { ...rows[0], mode: 'offer', offerNumber: 13 }])
  await painted()
  await wc.executeJavaScript(`
    document.querySelector('#copyFiles').click()
    document.querySelector('.fileRow button:last-child').click()
    chooseFile(1,{metaKey:true})
    document.querySelector('#copyFiles').click()
    document.querySelector('#selectFiles').click()
    document.querySelector('#receiveCopy').click()
  `)
  assert.deepEqual(ops.splice(0), [
    'copyFiles 10,12',
    'cancel 10',
    'copyFiles 10,11,12',
    'receiveCopy 10,11,12,13',
  ])
  const showRows = async (items: typeof rows) => {
    wc.send('update', 'transfer', items)
    await painted()
  }
  const arrived = [...rows, { ...rows[0], offerNumber: 14 }]
  await showRows(rows)
  const shifted = await press('#copyFiles')
  await showRows(arrived)
  await shifted('mouseUp', 1)
  assert.deepEqual(ops, [])
  // With a full list, adding another file no longer moves the toolbar.
  const full = [...arrived, { ...rows[0], offerNumber: 15 }, { ...rows[0], offerNumber: 16 }]
  await showRows(full)
  const copy = await press('#copyFiles')
  await showRows([...full, { ...rows[0], offerNumber: 17 }])
  await copy('mouseUp', 1)
  assert.deepEqual(ops.splice(0), ['copyFiles 10,11,12,14,15,16'])
  await showRows(arrived)
  const ready = await press()
  await showRows([...arrived, { ...rows[0], mode: 'offer', offerNumber: 15 }])
  await ready('mouseMove', -12)
  await ready('mouseUp', -12)
  assert.deepEqual(ops.splice(0), ['out 10,11,12,14'])
  await showRows(rows)
  const removed = await press()
  await showRows(rows.slice(1))
  await removed('mouseMove', -12)
  await removed('mouseUp', -12)
  assert.deepEqual(ops, [])
  await showRows(arrived.slice(1))
  await wc.executeJavaScript('chooseFile(0); chooseFile(2,{metaKey:true})')
  const selection = await press('.fileName')
  await selection('mouseMove', 12)
  await selection('mouseUp', 12)
  assert.deepEqual(ops.splice(0), ['out 11,14'])
  const single = await press('.fileRow:nth-child(2) .fileName')
  await single('mouseMove', 12)
  await single('mouseUp', 12)
  assert.deepEqual(ops.splice(0), ['out 12'])
  wc.send('update', 'metrics', { windowDrop: 'Window drop detected.' })
  await painted()
  assert.ok(
    await wc.executeJavaScript(
      "document.querySelector('#windowDrop:not([hidden])').textContent.includes('Window drop detected.')",
    ),
  )
  wc.send('update', 'state', {
    ...desktop,
    side: 'top',
    fileDrag: true,
    alignment: 'center',
    links: [['test-link', 'https://example.org/']],
  })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#side').value==='top' &&
    document.querySelector('#fileDragLabel').textContent==='Drag files to the top edge of the screen' &&
    document.querySelector('#alignment').value==='center' &&
    document.querySelector('#computers').style.flexDirection==='column-reverse' &&
    document.querySelector('#links span').textContent==='https://example.org/'
  `),
  )
  assert.deepEqual(ops, [])
  await wc.executeJavaScript(`
    document.querySelector('#links button').click()
    document.querySelector('#sendLink').click()
    document.querySelector('#linkAddress').value='https://example.org/test'
    document.querySelector('#linkForm').requestSubmit()
    document.querySelector('#linkDialog').close()
  `)
  assert.deepEqual(ops.splice(0), ['openLink test-link', 'sendLink https://example.org/test'])
  const firstShare = {
    ...desktop,
    active: true,
    sending: true,
    input: true,
    parked: true,
    session: 'first',
    canShare: true,
    status: 'Sharing one window',
    windows: [{ session: 'first', label: 'First test' }],
  }
  wc.send('update', 'state', { ...firstShare, sourceHidden: true, playbackOnDrop: false })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`(() => {
    document.querySelector('#settings').click()
    const playback = document.querySelector('#preferences[open] #playback')
    if (!playback?.offsetWidth || playback.disabled || playback.checked || !document.querySelector('#preferences #park').checked) return false
    playback.click()
    return true
  })()`),
  )
  assert.deepEqual(ops.splice(0), ['playbackOnDrop first'])
  wc.send('update', 'state', { ...firstShare, sourceHidden: true })
  await painted()
  assert.ok(
    await wc.executeJavaScript(
      "document.querySelector('#playback').checked && !document.querySelector('#playback').disabled && document.querySelector('#playbackNow').hidden",
    ),
  )
  wc.send('update', 'state', firstShare)
  await painted()
  await wc.executeJavaScript("document.querySelector('#playbackNow').click()")
  assert.deepEqual(ops.splice(0), ['playbackNow first'])
  wc.send('update', 'state', { ...firstShare, playback: 'playing', canShare: true })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#playback').checked && document.querySelector('#parkRow').hidden &&
    document.querySelector('#resize').disabled && !document.querySelector('#another').hidden
  `),
  )
  await wc.executeJavaScript(
    "document.querySelector('#playback').click(); document.querySelector('#preferences').close()",
  )
  assert.deepEqual(ops.splice(0), ['playbackOnDrop first'])
  wc.send('update', 'state', firstShare)
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#another').click()
    document.querySelector('#picker').open && !document.querySelector('#input').checked &&
    !document.querySelector('#resize').checked && !document.querySelector('#parkRow').offsetWidth &&
    document.querySelector('#audio').value==='local'
  `),
  )
  await wc.executeJavaScript("document.querySelector('#picker').close()")
  await painted()
  assert.deepEqual(ops.splice(0), ['pick undefined'])
  for (const mac of [false, true]) {
    const player = {
      ...firstShare,
      mac,
      peer: { ...desktop.peer, mac: !mac },
      windows: [{ ...firstShare.windows[0], soundSession: 'first' }],
    }
    wc.send('update', 'state', player)
    await painted()
    const names = await wc.executeJavaScript(`(() => {
      const buttons = [...document.querySelectorAll('.soundChoices button')]
      if (!buttons.every(b => b.offsetWidth) || buttons[0].getAttribute('aria-pressed')!=='true') throw Error('Missing local route')
      buttons[1].click()
      return buttons.map(b => b.textContent)
    })()`)
    assert.deepEqual(names, [mac ? 'This Mac' : 'This PC', mac ? 'Windows PC' : 'Mac', 'Both'])
    assert.deepEqual(ops.splice(0), ['moveAppSound first'])
    wc.send('update', 'state', {
      ...player,
      windows: [{ ...player.windows[0], moveApp: true, soundEnabled: true, sourceHidden: true }],
    })
    await painted()
    await wc.executeJavaScript(`(() => {
      const [here,other,both] = document.querySelectorAll('.soundChoices button')
      if (here.disabled || !both.disabled || other.getAttribute('aria-pressed')!=='true') throw Error('Hidden player must allow return only')
      here.click()
    })()`)
    assert.deepEqual(ops.splice(0), ['appSound first'])
  }
  const both = {
    ...firstShare,
    canShare: false,
    session: 'second',

    input: false,
    parked: false,
    windows: [
      {
        ...firstShare.windows[0],
        soundSession: 'first',
        canMoveSound: true,
        tabSound: true,
        tabLive: true,
        soundEnabled: true,
      },
      { session: 'second', label: 'Second test', soundSession: 'second', canMoveSound: true },
    ],
  }
  wc.send('update', 'state', both)
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#sessionList').value==='second' && document.querySelector('#another').hidden &&
    !document.querySelector('#playback').disabled && !document.querySelector('#playbackNow').hidden &&
    document.querySelector('#placementWindow').textContent==='Second test'
  `),
  )
  await wc.executeJavaScript(`
    const [active,mode] = document.querySelectorAll('#windowSound select')
    if(!mode.offsetWidth || !mode.querySelector('option[value=tab]') || mode.value!=='local'||active.value!=='tab')throw Error('Missing tab audio choice')
    active.value = 'local'
    active.dispatchEvent(new Event('change'))
    mode.value = 'tab'
    mode.dispatchEvent(new Event('change'))
    document.querySelector('#pick').click()
    document.querySelector('#input').click()
    document.querySelector('#picker').close()
    document.querySelector('#sessionList').value='first'
    document.querySelector('#sessionList').dispatchEvent(new Event('change'))
  `)
  assert.deepEqual(ops.splice(0), [
    'appSound first',
    'tabSound second',
    'input second',
    'selectWindow first',
  ])
  wc.send('update', 'state', {
    ...both,
    session: 'first',
    windows: [
      { ...both.windows[0], sourceHidden: true },
      { ...both.windows[1], canShowChooser: true, tabSound: true },
    ],
  })
  await painted()
  await wc.executeJavaScript(`
    const hiddenSound = document.querySelector('#windowSound select')
    if(hiddenSound.disabled || hiddenSound.options[0].disabled || !hiddenSound.querySelector('option[value=application]').disabled)throw Error('Hidden source must allow return only')
    if(!document.querySelector('#windowSound button').offsetWidth)throw Error('Missing picker recovery')
    document.querySelector('#windowSound button').click()
  `)
  assert.deepEqual(ops.splice(0), ['showChooser second'])
  wc.send('update', 'state', { ...both, session: 'first', input: true, parked: true })
  await painted()
  await wc.executeJavaScript(`
    document.querySelector('#pick').click()
    document.querySelector('#stop').click()
  `)
  assert.deepEqual(ops.splice(0), ['stop first'])
  const five = {
    ...both,
    windowLimit: 5,
    windows: [
      ...both.windows,
      ...['third', 'fourth', 'fifth'].map((session) => ({ session, label: session })),
    ],
  }
  wc.send('update', 'state', five)
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#sessionList').length===5 &&
    document.querySelector('#sessionStatus').textContent==='Sharing 5 windows' &&
    document.querySelector('#windowLimit').textContent==='5 of 5 live windows' &&
    document.querySelector('#another').hidden && document.querySelector('#explorerHint').hidden
  `),
  )
  wc.send('update', 'state', {
    ...five,
    windows: [...five.windows.slice(0, 4), { session: 'replacement', label: 'Replacement' }],
  })
  await painted()
  await wc.executeJavaScript(`
    const list=document.querySelector('#sessionList')
    list.value='replacement'
    list.dispatchEvent(new Event('change'))
  `)
  assert.deepEqual(ops.splice(0), ['selectWindow replacement'])
  const mixed = {
    ...desktop,
    active: true,
    sending: false,
    session: 'received',
    status: 'Receiving one window',
    canShare: true,
    peer: { ...desktop.peer, duplex: true },
    mac: false,
    playbackBuild: false,
    extraDisplays: [{ id: 9, label: 'Test virtual monitor', width: 1920, height: 1080 }],
    windows: [
      { session: 'received', label: 'Window 1', sending: false },
      { session: 'local', label: 'Local test', sending: true, soundSession: 'local' },
    ],
  }
  wc.send('update', 'state', mixed)
  await painted()
  assert.ok(
    await wc.executeJavaScript(`(() => {
    const selector=document.querySelector('#moveAsideOnDrop')
    selector.value='display:9'
    selector.dispatchEvent(new Event('change'))
    document.querySelector('#another').click()
    return document.querySelector('#sessionStatus').textContent==='1 sending · 1 receiving' &&
      !document.querySelector('#another').hidden && document.querySelector('#picker').open &&
      !document.querySelector('#input').checked && !document.querySelector('#windowSound').hidden &&
      selector.value==='display:9'
  })()`),
  )
  await wc.executeJavaScript("document.querySelector('#picker').close()")
  assert.deepEqual(ops.splice(0), ['playbackMonitor 9', 'pick undefined'])
  console.log('Verified reverse-direction picker, per-source audio and extended display selection')
  wc.send('update', 'state', { ...firstShare, mac: false, playbackOnDrop: false })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
      !document.querySelector('#playbackRow').hidden &&
      document.querySelector('#placementHint').textContent.includes('MikeTheTech')
    `),
  )
  wc.send('update', 'state', { ...firstShare, mac: false, explorer: true, playbackBuild: false })
  await painted()
  assert.ok(
    await wc.executeJavaScript(`
    document.querySelector('#playbackRow').hidden && !document.querySelector('#moveAsideOnDropRow').hidden &&
    !document.querySelector('#placementHint').textContent.includes('MikeTheTech') &&
    document.querySelector('#moveAsideLabel').textContent.includes('sharing or dragging') &&
    !document.querySelector('#explorerHint').hidden &&
    document.querySelector('#explorerHint').textContent.trim().includes('Show more options → Send to → Send with Span') &&
    !document.querySelector('#parkRow').hidden
  `),
  )
  wc.send('update', 'state', desktop)
  await painted()
  await wc.executeJavaScript(`
    document.getElementById('settings').click()
    document.querySelector('#preferences[open] #quit').click()
  `)
  assert.deepEqual(ops.splice(0), ['quit undefined'])
  console.log(
    'Verified drag acceptance, fresh movement, early release, replacement, Escape, selection, copy, layout, web links and Quit',
  )
}

// Deliberately separate native windows. No discovery, OS input injection or file uploads.
async function receiveLocal() {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea
  const left = x + Math.max(0, Math.floor((width - 940) / 2)),
    top = y + Math.max(0, Math.floor((height - 350) / 2))
  const source = new BrowserWindow({
    x: left,
    y: top,
    width: 540,
    height: 350,
    show: false,
    webPreferences: { preload: join(__dirname, 'preload.cjs') },
  })
  const target = new BrowserWindow({
    x: left + 550,
    y: top,
    width: 390,
    height: 350,
    show: false,
    webPreferences: { sandbox: true },
  })
  const wc = source.webContents
  const bytes = readFileSync(join(__dirname, 'span.png'))
  const icon = nativeImage.createFromBuffer(bytes).resize({ width: 18 })
  const a: Transfer = new Transfer((_, p) => !!setTimeout(() => b.receive(p), 75))
  const b: Transfer = new Transfer((_, p) => !!setTimeout(() => a.receive(p), 75))
  let finished = false
  const end = (code: number, message: string) => {
    if (finished) return
    finished = true
    b.update = () => {}
    a.cancel(false)
    b.cancel(false)
    console.log(message)
    app.exit(code)
  }
  for (const w of [source, target]) {
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.on('close', () => end(1, 'Local test closed'))
    w.removeMenu()
  }
  setTimeout(() => end(1, 'Local test timed out'), 300000)
  a.error = b.error = () => end(1, 'Transfer failed')
  b.update = () => {
    wc.send('update', 'transfer', b.mode ? [b.state()] : [])
    if (b.mode) console.log('Transfer', b.mode)
    else if (!a.mode) a.offerPng(bytes)
  }
  ipcMain.handle('call', ({ sender }, op, n) => {
    if (sender !== wc || n?.length !== 1 || n[0] !== b.state()?.offerNumber) return
    if (op === 'accept') b.accept()
    if (op === 'cancel') end(1, 'Transfer cancelled')
  })
  ipcMain.on('send', ({ sender }, op, n) => {
    if (
      sender !== wc ||
      op !== 'out' ||
      b.mode !== 'ready' ||
      !source.isFocused() ||
      n?.length !== 1 ||
      n[0] !== b.state()?.offerNumber
    )
      return
    console.log('Starting native drag')
    wc.startDrag({ file: b.paths[0], files: b.paths, icon })
  })
  await Promise.all([
    source.loadFile(join(__dirname, 'desk.html')),
    target.loadFile(join(__dirname, '../scripts/drop-test.html')),
  ])
  await wc.executeJavaScript(`{
    for(const e of document.querySelectorAll('#pair, #devicesView, #settings, footer, .features, .actions, #copyFiles, #receiveCopy'))e.style.display='none'
    for(const e of document.querySelectorAll('#workspace,#linked,#session'))e.hidden=false
    document.title='Span · Local drag test'
    document.querySelector('#status').textContent='Offline test'
    document.querySelector('#session').textContent='Drag the image to the upload field. Keep holding while it loads.'
  }`)
  target.showInactive()
  source.show()
  a.offerPng(bytes)
  console.log('Ready for a physical drag')
  const result = await target.webContents
    .executeJavaScript(
      `new Promise(resolve=>{
    const input=document.querySelector('input')
    input.onchange=async()=>{
      const file=input.files[0]
      if(file?.name==='Span image.png'&&file.size===${bytes.length})resolve(new Uint8Array(await file.arrayBuffer()))
    }
  })`,
    )
    .catch((error) => {
      // Closing the test disposes the file input while the drop promise is pending.
      if (!finished) throw error
    })
  if (finished) return
  if (!bytes.equals(Buffer.from(result))) return end(1, 'Image bytes changed')
  end(0, 'Verified native drop into a local file input with identical PNG bytes')
}
