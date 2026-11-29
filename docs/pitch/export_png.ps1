# Exports each slide of the deck to PNG (for a visual check). Usage: powershell -File docs/pitch/export_png.ps1
$deck = Join-Path $PSScriptRoot 'FindMyDeal-pitch.pptx'
$out = Join-Path $env:TEMP 'fmd-deck'
New-Item -ItemType Directory -Force $out | Out-Null
Get-ChildItem $out -Filter *.png | Remove-Item
$pp = New-Object -ComObject PowerPoint.Application
try {
  $p = $pp.Presentations.Open($deck, $true, $false, $false)
  $i = 1
  foreach ($s in $p.Slides) { $s.Export((Join-Path $out ("slide{0:D2}.png" -f $i)), 'PNG', 1600, 900); $i++ }
  $p.Close()
} finally { $pp.Quit() }
Get-ChildItem $out -Filter *.png | ForEach-Object { $_.FullName }
