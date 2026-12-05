@echo off
title Landstar TMS (keep this window open)
cd /d "%~dp0"

rem Already running? Just open it.
powershell -NoProfile -Command "try { Invoke-WebRequest http://127.0.0.1:5173 -UseBasicParsing -TimeoutSec 3 | Out-Null; exit 0 } catch { exit 1 }"
if %errorlevel%==0 (
  echo The TMS is already running. Opening it...
  start "" http://127.0.0.1:5173
  timeout /t 3 >nul
  exit /b
)

rem Main PC (Daniel 2026-12-05): port 5173 is a link to the bot computer, so never start a TMS here.
rem Wait for the bot computer instead, then open it.
netsh interface portproxy show v4tov4 | findstr /c:"5173" >nul
if %errorlevel%==0 (
  echo This computer uses the TMS on the bot computer. Waiting for it to answer...
  powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { try { Invoke-WebRequest http://127.0.0.1:5173 -UseBasicParsing -TimeoutSec 3 | Out-Null; exit 0 } catch { Start-Sleep 3 } }; exit 1"
  if errorlevel 1 (
    echo The bot computer is not answering. Check that it is on and its TMS window is open.
    pause
    exit /b
  )
  start "" http://127.0.0.1:5173
  timeout /t 3 >nul
  exit /b
)

echo Starting the Landstar TMS...
echo Leave this window open while you work. Closing it turns the TMS off.
echo.
rem Open the TMS in your browser once the server is up.
rem The server first prepares the TMS (TMS Server.bat), so wait for it to answer before opening it.
start "" /min powershell -NoProfile -Command "for ($i=0; $i -lt 90; $i++) { try { Invoke-WebRequest http://127.0.0.1:5173 -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep 2 } }; Start-Process http://127.0.0.1:5173"
call "%~dp0TMS Server.bat"
echo.
echo The TMS has stopped. Double-click Start TMS to start it again.
pause
