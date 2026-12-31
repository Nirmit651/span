param([switch]$Check, [switch]$CheckParking)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$form = [System.Windows.Forms.Form]::new()
$form.Text = 'Span external test counter'
$form.ClientSize = [System.Drawing.Size]::new(720, 320)
$form.MinimumSize = [System.Drawing.Size]::new(420, 260)
$form.Font = [System.Drawing.Font]::new('Segoe UI', 18)
$field = [System.Windows.Forms.TextBox]::new()
$field.SetBounds(20, 24, 680, 84)
$field.Anchor = 'Left,Top,Right'
$field.ShortcutsEnabled = $true
$field.Text = 'replace me'
$button = [System.Windows.Forms.Button]::new()
$button.SetBounds(20, 110, 160, 60)
$button.Text = 'Count'
$count = [System.Windows.Forms.Label]::new()
$count.SetBounds(200, 121, 150, 60)
$count.Text = '0'
$button.Add_Click({ $count.Text = ([int]$count.Text + 1).ToString() })
$drop = [System.Windows.Forms.Label]::new()
$drop.SetBounds(20, 190, 680, 80)
$drop.Anchor = 'Left,Top,Right'
$drop.Text = 'Drop files here'
$drop.AllowDrop = $true
$drop.Add_DragEnter({
  if ($_.Data.GetDataPresent([System.Windows.Forms.DataFormats]::FileDrop)) {
    $_.Effect = [System.Windows.Forms.DragDropEffects]::Copy
  }
})
$drop.Add_DragDrop({
  $files = $_.Data.GetData([System.Windows.Forms.DataFormats]::FileDrop)
  $drop.Text = "Received $($files.Count) entries"
})
$form.Controls.AddRange(@($field,$button,$count,$drop))
if ($CheckParking) {
  # Use only this disposable form. Do not inject keystrokes or move the desktop cursor.
  $pad = [System.Windows.Forms.Panel]::new()
  $pad.SetBounds(400,110,280,64)
  $form.Controls.Add($pad)
  $script:gesture = ''
  $pad.Add_MouseDown({ $script:gesture = 'down' })
  $pad.Add_MouseMove({ if ($script:gesture -eq 'down') { $script:gesture = 'move' } })
  $pad.Add_MouseUp({ if ($script:gesture -eq 'move') { $script:gesture = 'up' } })
  $form.StartPosition = 'Manual'
  $area = ([System.Windows.Forms.Screen]::AllScreens | Sort-Object { $_.Bounds.Right } -Descending | Select-Object -First 1).WorkingArea
  $form.Location = [System.Drawing.Point]::new(($area.Left + 32), ($area.Top + 30))
  $form.Show()
  $form.Activate()
  $helper = [System.Diagnostics.Process]::new()
  $helper.StartInfo.FileName = (Resolve-Path "$PSScriptRoot/../dist/input.exe").Path
  $helper.StartInfo.UseShellExecute = $false
  $helper.StartInfo.Arguments = '--test-counter'
  $helper.StartInfo.RedirectStandardInput = $true
  $helper.StartInfo.RedirectStandardOutput = $true
  $helper.StartInfo.CreateNoWindow = $true
  [void]$helper.Start()
  function Wait-ForForm([scriptblock]$condition, [string]$label) {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
      [System.Windows.Forms.Application]::DoEvents()
      if (& $condition) { return }
      Start-Sleep -Milliseconds 10
    } while ($timer.ElapsedMilliseconds -lt 2500)
    throw "Timed out during $label"
  }
  function Expect-Line([string]$expected) {
    $line = $helper.StandardOutput.ReadLineAsync()
    Wait-ForForm { $line.IsCompleted } $expected
    if ($line.Result -ne $expected) { throw "Expected $expected, got $($line.Result)" }
  }
  function Wait-ForSpanChooser([string]$request) {
    # WindowState can change before the restored panel is hit-testable. Match Control.chooserReply.
    for ($attempt = 1; $attempt -le 6; $attempt++) {
      $delay = [Diagnostics.Stopwatch]::StartNew()
      Wait-ForForm { $delay.ElapsedMilliseconds -ge 50 * $attempt } 'waiting for chooser placement'
      $pipe.WriteLine("chooser $request")
      $reply = $helper.StandardOutput.ReadLineAsync()
      Wait-ForForm { $reply.IsCompleted } 'checking chooser placement'
      if ($reply.Result -eq 'chooserready') { return }
      if ($reply.Result -ne 'chooserfailed') { throw "Unexpected chooser reply: $($reply.Result)" }
    }
    throw 'Chooser still unavailable after six retries'
  }
  try {
    Expect-Line 'available'
    $initialBounds = $form.Bounds
    $middle = $button.PointToScreen([System.Drawing.Point]::new(($button.Width / 2), ($button.Height / 2)))
    $x = ($middle.X - $form.Left) / $form.Width
    $y = ($middle.Y - $form.Top) / $form.Height
    $point = [string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0:F5} {1:F5} 0', $x, $y)
    Write-Output "Counter $($form.Bounds), button $middle at $point"
    $pipe = $helper.StandardInput
    $pipe.WriteLine("target $($form.Handle.ToInt64()) 0 0 0 0")
    $chooser = [System.Windows.Forms.Form]::new()
    $chooser.Text = 'Span ' + [char]0xb7 + ' Tab sound 0123456789abcdef'
    $chooser.StartPosition = 'Manual'
    $chooser.Location = [System.Drawing.Point]::new(($area.Right - 12), ($area.Bottom - 12))
    $chooser.Show()
    try {
      $request = "$($form.Handle.ToInt64()) 0123456789abcdef"
      $pipe.WriteLine("chooser $($form.Handle.ToInt64()) 0123456789abcdee")
      Expect-Line 'chooserfailed'
      $pipe.WriteLine("chooser $request")
      Expect-Line 'chooserfailed'
      Wait-ForForm { $area.Contains($chooser.Bounds) } 'bringing the chooser fully on screen'
      Wait-ForSpanChooser $request
      $pipe.WriteLine("minimizeChooser $request")
      Wait-ForForm { $chooser.WindowState -eq 'Minimized' } 'minimizing just the chooser'
      if ($form.WindowState -ne 'Normal') { throw 'Source was minimized' }
      $pipe.WriteLine("chooser $request")
      Expect-Line 'chooserfailed'
      Wait-ForForm { $chooser.WindowState -eq 'Normal' } 'showing the chooser again'
      Wait-ForSpanChooser $request
      if ($form.Bounds -ne $initialBounds) { throw 'Showing the chooser moved the source' }
      Write-Output 'Verified moving only the tagged chooser on screen and reopening it'
    } finally {
      $chooser.Close()
    }
    $pipe.WriteLine('source 1')
    Expect-Line 'source 1 visible'
    $pipe.WriteLine('displaypark 0 0 0')
    Expect-Line 'parkfailed'
    if ($form.Bounds -ne $initialBounds) { throw 'Invalid destination moved the source' }
    $cover = [System.Windows.Forms.Form]::new()
    $cover.StartPosition = 'Manual'
    $cover.Bounds = $form.Bounds
    $cover.TopMost = $true
    $script:misdirected = $false
    $cover.Add_MouseDown({ $script:misdirected = $true })
    try {
      $cover.Show()
      $cover.Activate()
      $appeared = [Diagnostics.Stopwatch]::StartNew()
      Wait-ForForm { $cover.Visible -and $appeared.ElapsedMilliseconds -gt 350 } 'covering the original'
      $pipe.WriteLine("down $point")
      $pipe.WriteLine("up $point")
      $pipe.WriteLine('source 4')
      Expect-Line 'source 4 visible'
      if ($script:misdirected) { throw 'Click reached the covering window' }
      Wait-ForForm { $count.Text -eq '1' } 'client-scoped click behind a cover'
      $pipe.WriteLine('down 0.61 0.49 0')
      $pipe.WriteLine('move 0.79 0.49 0')
      $pipe.WriteLine('up 0.79 0.49 0')
      $pipe.WriteLine('source 5')
      Expect-Line 'source 5 visible'
      Wait-ForForm { $script:gesture -eq 'up' } 'client-scoped drag behind a cover'
      if ($script:misdirected) { throw 'Pointer input reached the covering window' }
      $count.Text = '0'
      $script:gesture = ''
      Write-Output 'Verified a covered click and drag without sending input to the cover'
    } finally { $cover.Close() }
    $pipe.WriteLine('park')
    Expect-Line 'parked'
    if ($form.Left -lt ($area.Right - 110) -or $form.Top -lt ($area.Bottom - 110)) {
      throw 'The original did not move aside'
    }
    $corner = $form.Bounds
    $form.WindowState = 'Minimized'
    Wait-ForForm { $form.WindowState -eq 'Minimized' } 'minimizing the parked original'
    $pipe.WriteLine('source 2')
    Expect-Line 'source 2 hidden'
    $pipe.WriteLine('maintain')
    Wait-ForForm { $form.WindowState -eq 'Normal' -and $form.Bounds -eq $corner } 'resuming while parked'
    $pipe.WriteLine('source 3')
    Expect-Line 'source 3 visible'
    $pipe.WriteLine("down $point")
    $pipe.WriteLine('reset')
    $pipe.WriteLine("up $point")
    $pipe.WriteLine("down $point")
    $pipe.WriteLine("up $point")
    Wait-ForForm { $count.Text -eq '1' } 'click while the original is still parked'
    $pipe.WriteLine('down 0.61 0.49 0')
    $pipe.WriteLine('move 0.79 0.49 0')
    $pipe.WriteLine('up 0.79 0.49 0')
    Wait-ForForm { $script:gesture -eq 'up' } 'drag inside the parked client'
    $pipe.WriteLine('down 0.62 0.49 0')
    $pipe.WriteLine('move 0.77 0.49 0')
    $pipe.WriteLine('reset')
    Wait-ForForm { $script:gesture -eq 'move' -and !$pad.Capture } 'cancellation before mouse-up'
    Write-Output 'Verified parked drag and cancellation inside the disposable client'
    $pipe.WriteLine('unpark')
    Expect-Line 'unparked'
    Wait-ForForm { $form.Bounds -eq $initialBounds } 'restore after click'
    $form.WindowState = 'Minimized'
    Wait-ForForm { $form.WindowState -eq 'Minimized' } 'minimize before placement'
    $pipe.WriteLine('park')
    Expect-Line 'parked'
    Wait-ForForm { $form.WindowState -eq 'Normal' -and $form.Bounds -eq $corner } 'park after early minimize'
    $form.WindowState = 'Minimized'
    Wait-ForForm { $form.WindowState -eq 'Minimized' } 'minimizing before EOF'
    $pipe.Close()
    Wait-ForForm { $helper.HasExited -and $form.WindowState -eq 'Normal' -and $form.Bounds -eq $initialBounds } 'restoring on EOF'
    if ($count.Text -ne '1') { throw 'Unexpected extra clicks' }
    Write-Output 'Verified minimized Windows recovery, parked click, cancelled click, return and EOF recovery'
  } finally {
    $helper.StandardInput.Close()
    $form.Close()
    $helper.Dispose()
  }
} elseif ($Check) {
  $form.Show()
  $button.PerformClick()
  if ($count.Text -ne '1' -or -not $field.ShortcutsEnabled) { throw 'Invalid test surface' }
  $form.Close()
} else {
  [System.Windows.Forms.Application]::Run($form)
}
$form.Dispose()
