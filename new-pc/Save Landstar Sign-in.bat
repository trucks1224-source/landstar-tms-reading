@echo off
title Save the Landstar sign-in for the bots (run on the BOT computer)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0save-login.ps1" %*
echo.
pause
