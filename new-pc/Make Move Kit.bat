@echo off
title Make the move kit (run on the OLD computer)
cd /d "%~dp0.."
rem Puts the two private files the new computer needs into one zip in Downloads (not the Desktop: OneDrive syncs it):
rem   .env                    your keys (Supabase, Gmail, DAT, Claude) - never on GitHub
rem   bot\agent-config.json   your Landstar posting codes
rem Send the zip to the new computer with Nearby Sharing, then DELETE it from both computers.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$kit = Join-Path $env:TEMP 'landstar-move-kit';" ^
  "if (Test-Path $kit) { Remove-Item $kit -Recurse -Force };" ^
  "New-Item -ItemType Directory -Force (Join-Path $kit 'bot') | Out-Null;" ^
  "if (-not (Test-Path '.env')) { Write-Host 'No .env found in this folder.' -ForegroundColor Red; exit 1 };" ^
  "Copy-Item '.env' $kit;" ^
  "if (Test-Path 'bot\agent-config.json') { Copy-Item 'bot\agent-config.json' (Join-Path $kit 'bot') };" ^
  "$zip = Join-Path (Join-Path $env:USERPROFILE 'Downloads') 'Landstar move kit.zip';" ^
  "if (Test-Path $zip) { Remove-Item $zip -Force };" ^
  "Compress-Archive -Path (Join-Path $kit '*') -DestinationPath $zip;" ^
  "Remove-Item $kit -Recurse -Force;" ^
  "Write-Host ('Done: ' + $zip) -ForegroundColor Green"
echo.
echo Next: in your Downloads folder, right-click "Landstar move kit" -^> Share -^> Nearby sharing -^> the new computer.
echo It holds your passwords: delete it from both computers once the new one is set up.
pause
