<#
  Installs the "Sync from app" macro into a COPY of the Leo-Ahema workbook.
  - The original workbook is never modified.
  - A dated backup of the original is made first.
  - The copy gets: module modAppSync, an "App Ref" column at the right of tblEntries,
    and a "Sync from app" button on the Records and Entry Form sheets.
  Usage:  powershell -ExecutionPolicy Bypass -File Install-AppSync.ps1 -Workbook "C:\path\Entries(AutoRecovered).xlsm" -Module "C:\path\modAppSync.bas"
#>
param(
  [Parameter(Mandatory = $true)][string]$Workbook,
  [Parameter(Mandatory = $true)][string]$Module
)
$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $Workbook)) { throw "Workbook not found: $Workbook" }
if (-not (Test-Path -LiteralPath $Module)) { throw "Module not found: $Module" }

$dir   = [System.IO.Path]::GetDirectoryName((Resolve-Path -LiteralPath $Workbook).Path)
$stamp = Get-Date -Format "yyyy-MM-dd_HHmm"
$backup = Join-Path $dir ("Entries BACKUP before app sync $stamp.xlsm")
$target = Join-Path $dir "Entries (App Sync).xlsm"
if (Test-Path -LiteralPath $target) { throw "'$target' already exists. Rename or remove it first, so nothing is overwritten." }

Copy-Item -LiteralPath $Workbook -Destination $backup
Copy-Item -LiteralPath $Workbook -Destination $target
Write-Host "Backup:   $backup"
Write-Host "New copy: $target"

# Excel only lets a script add VBA code when "Trust access to the VBA project object model" is on.
# Turn it on just for this install, then put the old value back.
$ver = $null; $regPath = $null; $oldVal = $null
$xl = New-Object -ComObject Excel.Application
try {
  $ver = $xl.Version
  $regPath = "HKCU:\Software\Microsoft\Office\$ver\Excel\Security"
  if (-not (Test-Path $regPath)) { New-Item -Path $regPath -Force | Out-Null }
  $oldVal = (Get-ItemProperty -Path $regPath -Name AccessVBOM -ErrorAction SilentlyContinue).AccessVBOM
  Set-ItemProperty -Path $regPath -Name AccessVBOM -Value 1 -Type DWord
  $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null
  $xl = New-Object -ComObject Excel.Application

  $xl.Visible = $false; $xl.DisplayAlerts = $false; $xl.EnableEvents = $false
  $xl.AutomationSecurity = 3   # open the copy with its macros disabled while we edit it
  $wb = $xl.Workbooks.Open($target)

  foreach ($c in @($wb.VBProject.VBComponents)) { if ($c.Name -eq "modAppSync") { $wb.VBProject.VBComponents.Remove($c) } }
  $wb.VBProject.VBComponents.Import($Module) | Out-Null

  $lo = $wb.Worksheets.Item("Records").ListObjects.Item("tblEntries")
  $has = $false; foreach ($col in $lo.ListColumns) { if ($col.Name -eq "App Ref") { $has = $true } }
  if (-not $has) { $col = $lo.ListColumns.Add(); $col.Name = "App Ref" }

  foreach ($sheetName in @("Records", "Entry Form")) {
    try { $ws = $wb.Worksheets.Item($sheetName) } catch { continue }
    foreach ($s in @($ws.Shapes)) { if ($s.Name -eq "btnSyncFromApp") { $s.Delete() } }
    if ($sheetName -eq "Records") { $left = $lo.Range.Cells(1, $lo.ListColumns.Count).Left + 90; $top = 4 } else { $left = 520; $top = 20 }
    $b = $ws.Shapes.AddShape(5, $left, $top, 130, 28)   # rounded rectangle
    $b.Name = "btnSyncFromApp"
    $b.Fill.ForeColor.RGB = 0x4D2B17                     # navy (BGR)
    $b.Line.Visible = 0
    $b.TextFrame2.TextRange.Text = "Sync from app"
    $b.TextFrame2.TextRange.Font.Bold = -1
    $b.TextFrame2.TextRange.Font.Size = 11
    $b.TextFrame2.TextRange.Font.Fill.ForeColor.RGB = 0xFFFFFF
    $b.TextFrame2.TextRange.ParagraphFormat.Alignment = 2
    $b.TextFrame2.VerticalAnchor = 3
    $b.OnAction = "SyncFromApp"
  }

  $wb.Save()
  $wb.Close($false)
  Write-Host "Installed: modAppSync, 'App Ref' column, 'Sync from app' buttons."
}
finally {
  if ($xl) { $xl.Quit(); [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) | Out-Null }
  if ($regPath) {
    if ($null -eq $oldVal) { Remove-ItemProperty -Path $regPath -Name AccessVBOM -ErrorAction SilentlyContinue }
    else { Set-ItemProperty -Path $regPath -Name AccessVBOM -Value $oldVal -Type DWord }
    Write-Host "Restored the Excel 'Trust access to the VBA project' setting."
  }
}
