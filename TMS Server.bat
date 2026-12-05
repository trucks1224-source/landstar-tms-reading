@echo off
rem The TMS server, started by Start TMS.bat and bot\watchdog.js (Daniel 2026-12-05: less memory).
rem It prepares the TMS into dist\ (vite build) and serves that (vite preview): one prepared file
rem instead of the hundreds the development server sends, so the server and the TMS page use less
rem memory. The local API (bots on/off, exports, chat inbox, DAT) runs the same either way.
rem Every start prepares the TMS again, so a restart always shows the newest version.
rem If preparing fails, the development server runs instead so the TMS still opens.
rem Changing the TMS code and want changes to show without a restart? Set TMS_DEV=1 first.
cd /d "%~dp0"
if "%TMS_DEV%"=="1" goto dev
echo Preparing the TMS (up to a minute)...
call npx vite build --logLevel warn
if errorlevel 1 goto failed
call npx vite preview
exit /b %errorlevel%

:failed
echo.
echo The TMS could not be prepared (see above). Starting it in development mode instead.
:dev
call npx vite --port 5173 --strictPort
