# Removes the Rally PTZ Windows helper installed by install.ps1. In PowerShell:
#   irm https://rally-ptz-control.vercel.app/win/uninstall.ps1 | iex
Get-Process -Name 'rally-ptz-helper' -ErrorAction SilentlyContinue | Stop-Process -Force
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'RallyPTZHelper' -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 700
Remove-Item -Recurse -Force (Join-Path $env:LOCALAPPDATA 'RallyPTZ') -ErrorAction SilentlyContinue
Write-Host 'Rally PTZ helper removed.'
