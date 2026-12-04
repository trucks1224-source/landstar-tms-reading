@echo off
title Let the main computer use this bot computer (run on the BOT computer)
rem Needs administrator rights once (firewall rule): Windows asks, click Yes.
net session >nul 2>&1 || (powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs" & exit /b)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0link.ps1" -Role bot
echo.
pause
