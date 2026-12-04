@echo off
title Connect this TMS window to the bot computer (run on the MAIN computer)
rem Needs administrator rights once (Windows port forward): Windows asks, click Yes.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0link.ps1" -Role main
echo.
pause
