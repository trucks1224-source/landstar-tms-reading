@echo off
title Update Landstar TMS (bot computer)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1" %*
echo.
pause
