# Sets up the WHOLE Landstar TMS + bots on a new computer (Daniel 2026-12-04: bots move to a
# 16 GB PC). Run by "Setup This PC.bat" from C:\LandstarTMS\new-pc after the code is downloaded
# from GitHub. Safe to run again.
#   1. Node.js (installs it with winget when missing)
#   2. The TMS and bot packages, and the bots' own Chrome
#   3. The move kit: .env and bot\agent-config.json from the old computer
#   4. Starts at sign-in: the "Landstar Watchdog Keeper" task (every 5 min) + the Startup shortcut
#   5. The computer never sleeps while plugged in
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Step($text) { Say ''; Say "=== $text ===" 'Cyan' }

Say "Landstar setup in $root" 'Cyan'
if ($root -ne 'C:\LandstarTMS') { Say "Note: the TMS is meant to live in C:\LandstarTMS (it is in $root)." 'Yellow' }

Step '1. Node.js'
function Get-NodeMajor { try { return [int]((& node -v) -replace '^v(\d+).*', '$1') } catch { return 0 } }
if ((Get-NodeMajor) -lt 22) {
  Say 'Installing Node.js (say Yes if Windows asks)...' 'Yellow'
  winget install --id OpenJS.NodeJS -e --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  if ((Get-NodeMajor) -lt 22) { Say 'Node.js did not install. Install it from https://nodejs.org, then run Setup again.' 'Red'; exit 1 }
}
Say ("Node.js " + (& node -v)) 'Green'
if (-not (Test-Path 'C:\Program Files\Google\Chrome\Application\chrome.exe')) {
  Say 'Installing Google Chrome (the TMS window opens in it)...' 'Yellow'
  winget install --id Google.Chrome -e --accept-source-agreements --accept-package-agreements
}

Step '2. TMS and bot packages (a few minutes)'
& npm install --no-audit --no-fund
if ($LASTEXITCODE) { Say 'npm install failed for the TMS.' 'Red'; exit 1 }
Push-Location (Join-Path $root 'bot')
& npm install --no-audit --no-fund
if ($LASTEXITCODE) { Pop-Location; Say 'npm install failed for the bots.' 'Red'; exit 1 }
& npx playwright install chromium
Pop-Location
Say 'Packages installed.' 'Green'

Step '3. Move kit (.env and posting codes)'
$kit = Get-ChildItem -Path ([Environment]::GetFolderPath('Desktop')), (Join-Path $env:USERPROFILE 'Downloads') -Filter 'Landstar move kit*.zip' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($kit) {
  Expand-Archive -Path $kit.FullName -DestinationPath $root -Force
  Say "Unpacked $($kit.Name)." 'Green'
}
if (-not (Test-Path (Join-Path $root '.env'))) {
  Say 'The .env file is missing. Put "Landstar move kit.zip" on the Desktop (from the old computer), then run Setup again.' 'Red'
  exit 1
}
if (-not (Test-Path (Join-Path $root 'bot\agent-config.json'))) { Say 'bot\agent-config.json (posting codes) is missing: it was not in the move kit.' 'Yellow' }
Say '.env is in place.' 'Green'

Step '4. Start at sign-in'
$vbs = Join-Path $root 'bot\keep-watchdog.vbs'
$action = New-ScheduledTaskAction -Execute "$env:WINDIR\System32\wscript.exe" -Argument "//B //Nologo `"$vbs`"" -WorkingDirectory $root
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$atLogon.Delay = 'PT30S'
$every5 = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName 'Landstar Watchdog Keeper' -Action $action -Trigger $atLogon, $every5 -Settings $settings -Description 'Starts the Landstar watchdog if it is not running (at sign-in and every 5 minutes).' -Force | Out-Null
$shell = New-Object -ComObject WScript.Shell
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Landstar TMS.lnk'
$link = $shell.CreateShortcut($startup)
$link.TargetPath = Join-Path $root 'Start At Sign-in.bat'
$link.WorkingDirectory = $root
$link.WindowStyle = 7
$link.Save()
$desk = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Start Landstar TMS.lnk'))
$desk.TargetPath = Join-Path $root 'Start At Sign-in.bat'
$desk.WorkingDirectory = $root
$desk.Save()
Say 'The watchdog keeper task, the Startup shortcut and a desktop shortcut are set.' 'Green'
# The "Update Landstar TMS" desktop icon (new-pc\update.ps1 makes it; -Test downloads nothing).
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'new-pc\update.ps1') -Test | Out-Null

Step '5. Never sleep while plugged in'
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
Say 'Sleep is off while plugged in (the screen can still turn off).' 'Green'

Say ''
Say 'All set.' 'Green'
Say 'Make sure the bots are OFF on the old computer before this one starts (or loads post twice).' 'Yellow'
$answer = (Read-Host 'Start the TMS and the bots now? (Y/n)').Trim()
if ($answer -notmatch '^[nN]') { Start-Process -FilePath (Join-Path $root 'Start At Sign-in.bat') -WorkingDirectory $root }
