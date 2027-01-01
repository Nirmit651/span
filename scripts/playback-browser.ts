import { browserPath, panelArgs } from '../src/tab-audio.ts'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

export function windowsTestBrowser(name: string, area: Electron.Rectangle) {
  const executable = browserPath(name)
  if (!executable) throw Error('Test browser unavailable: ' + name)
  const dir = mkdtempSync(join(tmpdir(), 'span-video-'))
  const title = 'Span-' + randomUUID()
  const url = pathToFileURL(join(__dirname, '../scripts/browser-test.html'))
  url.hash = title
  const child = spawn(
    executable,
    [
      '--user-data-dir=' + dir,
      '--no-first-run',
      '--no-default-browser-check',
      '--window-position=' + (area.x + 55) + ',' + (area.y + 55),
      '--window-size=760,500',
      url.href,
    ],
    { stdio: 'ignore', timeout: 75000 },
  )
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  return {
    title,
    openChooser(url: string, fail: () => void) {
      const panel = spawn(executable, ['--user-data-dir=' + dir, ...panelArgs(url)], {
        stdio: 'ignore',
      })
      panel.once('error', fail)
    },
    async minimize(id: number, cover: number) {
      if (
        !Number.isSafeInteger(id) ||
        !Number.isSafeInteger(cover) ||
        !child.pid ||
        child.exitCode !== null
      )
        throw Error('Invalid test window')
      // PowerShell startup may be slow on a fresh Windows runner. Never
      // block the main process that must observe the minimize and recover.
      const { stdout } = await promisify(execFile)(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `
        Add-Type -Name TestWindow -Namespace Span -MemberDefinition '
          [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr w, int mode);
          [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
          [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr w);
          [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr w);'
        # Electron can still report focus after the OS foreground has changed.
        $before = [Span.TestWindow]::GetForegroundWindow().ToInt64()
        $hadFocus = $before -eq ${cover}
        # ShowWindowAsync only queues the request. Verify the test window before
        # each attempt and wait for Windows to report it minimized.
        for ($attempt = 0; $attempt -lt 2; $attempt++) {
          $p = Get-Process -Id ${child.pid} -ErrorAction Stop
          if ($p.MainWindowHandle.ToInt64() -ne ${id} -or !$p.MainWindowTitle.StartsWith('${title}')) { exit 1 }
          if (![Span.TestWindow]::ShowWindowAsync($p.MainWindowHandle, 7)) { exit 2 }
          for ($i = 0; $i -lt 25; $i++) {
            if ([Span.TestWindow]::IsIconic($p.MainWindowHandle)) {
              for ($j = 0; $j -lt 150; $j++) {
                Start-Sleep -Milliseconds 20
                if (![Span.TestWindow]::IsIconic($p.MainWindowHandle)) {
                  $elapsed = 0
                  foreach ($delay in 200,300) {
                    Start-Sleep -Milliseconds $delay
                    $elapsed += $delay
                    $after = [Span.TestWindow]::GetForegroundWindow().ToInt64()
                    Write-Output "Native foreground: ms=$elapsed cover before=$hadFocus cover after=$($after -eq ${cover}) unchanged=$($before -eq $after) original after=$($after -eq ${id})"
                    if (![Span.TestWindow]::IsWindowVisible($p.MainWindowHandle) -or [Span.TestWindow]::IsIconic($p.MainWindowHandle)) { throw 'Restored browser is hidden' }
                    if ($hadFocus -and $after -ne ${cover}) { throw 'Native cover lost foreground on restore' }
                    if ($before -ne ${id} -and $after -eq ${id}) { throw 'Minimized browser took foreground on restore' }
                  }
                  exit 0
                }
              }
              throw 'The disposable Chrome window stayed minimized'
            }
            Start-Sleep -Milliseconds 20
          }
        }
        throw 'Windows did not minimize the disposable browser'
      `,
        ],
        { windowsHide: true, timeout: 15000 },
      )
      console.log(stdout.trim())
    },
    async stop() {
      child.kill()
      await closed
      rmSync(dir, { recursive: true, force: true, maxRetries: 6 })
    },
  }
}

// Launch only fresh, isolated test processes. No debugging port, extension,
// default profile or browser occlusion flag. Keep sample media local.
export function testBrowser(name: string) {
  const apps = new Map([
    ['chrome', 'Google Chrome'],
    ['brave', 'Brave Browser'],
    ['edge', 'Microsoft Edge'],
  ])
  const app = apps.get(name)
  if (!app && name !== 'webkit') throw Error('Use chrome, brave, edge or webkit')
  const executable = app
    ? '/Applications/' + app + '.app/Contents/MacOS/' + app
    : join(__dirname, 'playback-webkit')
  if (!app)
    execFileSync('clang++', [
      '-std=c++20',
      '-fobjc-arc',
      '-framework',
      'WebKit',
      '-framework',
      'AppKit',
      'tests/playback-webkit.mm',
      '-o',
      executable,
    ])
  if (!existsSync(executable)) throw Error('Test browser unavailable: ' + name)
  const dir = mkdtempSync(join(tmpdir(), 'span-video-'))
  const title = 'Span ' + randomUUID().slice(0, 12)
  const page = join(dir, 'play.html')
  execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x0b8376:s=960x540:r=30:d=45',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x44cfb2:s=100x540:r=30:d=45',
    '-filter_complex',
    'overlay=x=430+320*sin(t*PI/2):y=0',
    '-an',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    join(dir, 'test.mp4'),
  ])
  writeFileSync(
    page,
    `<!doctype html><meta charset=utf-8><title>${title}</title><style>body{margin:0;background:#0b8376}
    video{width:100vw;height:100vh;object-fit:fill}</style>
    <video src="test.mp4" autoplay muted playsinline loop></video>
    <script>const video=document.querySelector('video')
    const label=location.hash?location.hash.slice(1)+' ${title.slice(5)}':'${title}'
    let clicks=0, keys=0, moves=0
    function toggle(){if(video.paused)video.play();else video.pause()}
    function update(){document.title=label+' '+(video.paused?'Paused':'Playing')+' · Clicks '+clicks+' · Space '+keys}
    video.onpause=video.onplay=update
    video.onclick=()=>{clicks++;moves=0;toggle()}
    video.onmousemove=e=>{if(!e.buttons&&clicks>=2&&++moves===5)document.title+=' Hover'}
    window.onkeydown=e=>{if(e.code==='Space'&&!e.repeat){e.preventDefault();keys++;toggle()}}
    </script>`,
  )
  const child = app
    ? spawn(
        executable,
        [
          '--user-data-dir=' + join(dir, 'profile'),
          '--no-first-run',
          '--no-default-browser-check',
          '--window-size=760,500',
          pathToFileURL(page).href,
        ],
        { stdio: 'ignore', timeout: 70000 },
      )
    : spawn(executable, [page], { timeout: 70000 })
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()))
  async function stop() {
    child.kill()
    const timeout = setTimeout(() => child.kill('SIGKILL'), 4000)
    await closed
    clearTimeout(timeout)
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
  function openChooser(url: string) {
    if (!app) throw Error('Requires a test browser profile')
    spawn(
      executable,
      [
        '--user-data-dir=' + join(dir, 'profile'),
        ...(url.startsWith('http:') ? panelArgs(url) : ['--new-window', url]),
      ],
      {
        stdio: 'ignore',
        timeout: 10000,
      },
    )
  }
  function openVideo(index: number) {
    openChooser(pathToFileURL(page).href + '#Video' + index)
    return 'Video' + index + ' ' + title.slice(5)
  }
  return { title, stop, openChooser, openVideo, status: () => child.exitCode ?? 'running' }
}
