# "Update Landstar TMS" (Daniel 2026-12-04: "so updating is a double-click"). Run on the BOT computer
# by its desktop icon (new-pc\Update Landstar TMS.bat):
#   1. Downloads the latest TMS from GitHub (git pull; changes made on this computer are kept).
#   2. Installs new packages when package.json changed.
#   3. Restarts what needs it: the bots when bot files changed, the TMS server when its setup
#      (vite.config.js, .env reading) or the TMS screens changed: it serves a prepared copy of the TMS
#      (TMS Server.bat) and prepares it again when it restarts.
#   4. Puts the "Update Landstar TMS" icon on the desktop if it is missing.
param([switch]$Test)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }

$git = (Get-Command git -ErrorAction SilentlyContinue).Source
if (-not $git) { $git = 'C:\Program Files\Git\cmd\git.exe' }
if (-not (Test-Path $git)) { Say 'Git is not installed. Run: winget install --id Git.Git -e' 'Red'; exit 1 }

# The desktop icon (made once).
$desktop = [Environment]::GetFolderPath('Desktop')
$icon = Join-Path $desktop 'Update Landstar TMS.lnk'
if (-not (Test-Path $icon)) {
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($icon)
  $link.TargetPath = Join-Path $root 'new-pc\Update Landstar TMS.bat'
  $link.WorkingDirectory = $root
  $link.IconLocation = "$env:WINDIR\System32\shell32.dll,238"
  $link.Description = 'Download the latest Landstar TMS and restart what needs it'
  $link.Save()
  Say 'Added the "Update Landstar TMS" icon to the desktop.' 'Green'
}
if ($Test) { Say 'Test run: the icon is checked; nothing is downloaded or restarted.' 'Yellow'; exit 0 }

Say '=== Updating the Landstar TMS ===' 'Cyan'
$before = (& $git rev-parse HEAD).Trim()
& $git pull --ff-only --autostash
if ($LASTEXITCODE) { Say 'The update could not be downloaded (see above). Nothing was changed. Send Claude a screenshot.' 'Red'; exit 1 }
$after = (& $git rev-parse HEAD).Trim()
if ($before -eq $after) { Say 'Already up to date. Nothing to do.' 'Green'; exit 0 }

$changed = @(& $git diff --name-only $before $after)
Say ("Downloaded {0} changed file(s)." -f $changed.Count) 'Green'

if ($changed -contains 'package.json') {
  Say 'New TMS packages: installing (a minute)...' 'Yellow'
  & npm install --no-audit --no-fund
}
if ($changed -contains 'bot/package.json') {
  Say 'New bot packages: installing (a minute)...' 'Yellow'
  Push-Location (Join-Path $root 'bot'); & npm install --no-audit --no-fund; Pop-Location
}

$botFiles = @($changed | Where-Object { $_ -like 'bot/*' -and $_ -notlike '*.test.js' -and $_ -like '*.js' })
$serverFiles = @($changed | Where-Object { $_ -in @('vite.config.js', 'package.json', 'index.html', 'TMS Server.bat') -or $_ -like 'api/*' -or $_ -like 'src/*' -or $_ -like 'public/*' })
$botScripts = 'upload\.js|helper\.js|removal\.js|rates\.js|refresh-bot\.js|email-bot\.js|chat-bot\.js'
# The watchdog is only restarted when its own file changed (2026-12-07: an update stopped it with
# the bots and the TMS server, and nothing came back for 11 minutes, until the keeper task). A running
# watchdog starts the bots and the TMS server again by itself within about a minute.
if ($changed -contains 'bot/watchdog.js') { $botScripts += '|watchdog\.js' }
if ($botFiles.Count) {
  Say 'Bot files changed: restarting the bots (the watchdog starts them again in about a minute; they sign in by themselves).' 'Yellow'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match $botScripts } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
# The email bot also loads TMS library files (src/lib, api/_lib: settlements, emails). 2026-12-06:
# a settlement change reached the TMS but not the email bot, which kept the old one until restarted.
$emailBotFiles = @($changed | Where-Object { ($_ -like 'src/lib/*' -or $_ -like 'api/_lib/*') -and $_ -notlike '*.test.js' })
if ($emailBotFiles.Count -and -not $botFiles.Count) {
  Say 'TMS library changed: restarting the email bot (the watchdog starts it again in about a minute).' 'Yellow'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'email-bot\.js' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
if ($serverFiles.Count) {
  Say 'TMS changed: restarting the TMS server (it prepares the new version, about a minute).' 'Yellow'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'vite' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
# The watchdog brings back the TMS and every bot. Started here directly if it is not running
# (not "Start At Sign-in.bat": that one also waits for the TMS and opens the TMS window).
$watchdogRunning = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'watchdog\.js' }
if (-not $watchdogRunning) {
  Say 'Starting the watchdog (it starts the TMS server and the bots again).' 'Yellow'
  Start-Process -FilePath (Join-Path $root 'Start Everything (watchdog).bat') -WorkingDirectory $root -WindowStyle Minimized
}
Say 'Done. Once the TMS server is back (about a minute), press F5 in the TMS to see the changes.' 'Green'
