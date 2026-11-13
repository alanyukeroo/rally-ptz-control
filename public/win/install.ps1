# Rally PTZ: one-time Windows helper setup. In PowerShell:
#
#   irm https://rally-ptz-control.vercel.app/win/install.ps1 | iex
#
# Installs a small background helper that lets the Rally PTZ web app save the Logitech
# Rally's Home position (browsers can't send that command). It starts automatically at
# sign-in, needs no admin rights and only listens on 127.0.0.1.
# Remove it with:  irm https://rally-ptz-control.vercel.app/win/uninstall.ps1 | iex

$ErrorActionPreference = 'Stop'
$Base = if ($env:RALLY_PTZ_BASE) { $env:RALLY_PTZ_BASE.TrimEnd('/') } else { 'https://rally-ptz-control.vercel.app' }
$Dir = Join-Path $env:LOCALAPPDATA 'RallyPTZ'
$Exe = Join-Path $Dir 'rally-ptz-helper.exe'
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$Port = 47800

Write-Host 'Rally PTZ: installing the Windows helper...' -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $Dir | Out-Null

$web = New-Object System.Net.WebClient
$tmp = Join-Path $Dir 'download.tmp'
try {
  $web.DownloadFile("$Base/win/rally-ptz-helper.exe", $tmp)
  $expected = $web.DownloadString("$Base/win/rally-ptz-helper.exe.sha256").Trim().ToUpper()
} catch {
  throw "Download failed from $Base ($($_.Exception.Message))"
}
$actual = (Get-FileHash $tmp -Algorithm SHA256).Hash.ToUpper()
if ($actual -ne $expected) {
  Remove-Item $tmp -Force
  throw 'Checksum mismatch, not installing. Try again in a minute.'
}

# Stop a previous version before replacing it.
Get-Process -Name 'rally-ptz-helper' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 700
Move-Item -Force $tmp $Exe
Unblock-File $Exe -ErrorAction SilentlyContinue

# Start at sign-in (current user only), allowing the site this script came from.
Set-ItemProperty -Path $RunKey -Name 'RallyPTZHelper' -Value "`"$Exe`" --origins $Base"
Start-Process -FilePath $Exe -ArgumentList '--origins', $Base -WindowStyle Hidden

for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/health" -TimeoutSec 2
    Write-Host 'Done. The Rally PTZ helper is running and starts automatically at sign-in.' -ForegroundColor Green
    if ($health.camera) {
      Write-Host "   Camera found: $($health.device). Go back to the browser tab: it connects by itself."
    } else {
      Write-Host '   Rally camera not detected yet. Plug it in; the page connects once it is found.'
    }
    return
  } catch { }
}
Write-Host "The helper was installed but didn't answer on port $Port. Log: $Dir\helper.log" -ForegroundColor Yellow
