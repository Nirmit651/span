param([switch]$Check)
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
if ($Check) {
  $form.Show()
  $button.PerformClick()
  if ($count.Text -ne '1' -or -not $field.ShortcutsEnabled) { throw 'Invalid test surface' }
  $form.Close()
} else {
  [System.Windows.Forms.Application]::Run($form)
}
$form.Dispose()
