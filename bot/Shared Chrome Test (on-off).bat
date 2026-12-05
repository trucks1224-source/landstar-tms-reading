@echo off
title Shared Chrome test mode
cd /d "%~dp0"
rem Turns the shared-Chrome test mode on or off (bot\shared-browser.js): the refresh bot, removal
rem bot and rate worker share one Chrome instead of three. Then restarts those three bots; the
rem watchdog starts them again in about a minute, in the new mode.
if exist "shared-chrome.txt" (
  del "shared-chrome.txt"
  echo Shared Chrome test mode is now OFF. Each of the three bots opens its own Chrome again.
) else (
  type nul > "shared-chrome.txt"
  echo Shared Chrome test mode is now ON. The refresh bot, removal bot and rate worker will share one Chrome.
  echo If it asks, sign in to Landstar once in the new shared Chrome window.
)
echo.
echo Restarting the refresh bot, removal bot and rate worker...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'removal\.js|rates\.js|refresh-bot\.js|shared-browser\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
echo Done. The watchdog starts them again in about a minute (the watchdog must be running).
pause
