# "Update Landstar TMS" (Daniel 2026-12-04: "so updating is a double-click"). Run on the BOT computer
# by its desktop icon (new-pc\Update Landstar TMS.bat):
#   1. Downloads the latest TMS from GitHub (git pull; changes made on this computer are kept).
#   2. Installs new packages when package.json changed.
#   3. Restarts what needs it: the bots when bot files changed, the TMS server when its setup
#      (vite.config.js, .env reading) or the TMS screens changed: it serves a prepared copy of the TMS
#      (TMS Server.bat) and prepares it again when it restarts.
#   4. Puts the "Update Landstar TMS" icon on the desktop if it is missing.
# Before it restarts the bots it waits for an upload to Landstar in progress to finish (2026-12-10).
#   -WaitTestUrl <status address>: tests only that wait (nothing is downloaded, restarted or made).
param([switch]$Test, [string]$WaitTestUrl = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }

# An upload to Landstar in progress (Daniel 2026-12-10: an update at 8:07 AM stopped the helper bot in the
# middle of Para VAN file 1 of 3, and its loads stayed off Landstar for an hour). The upload bot answers on
# http://127.0.0.1:47615/status: its own state "uploading", or the helper bot "Posting an export file"
# (also waited for: the helper assigning a truck on Landstar or filling in MercuryGate).
# No answer = the upload bot is not running: nothing to wait for.
function Test-UploadInProgress([string]$Url = 'http://127.0.0.1:47615/status') {
  try {
    $status = (Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5).Content | ConvertFrom-Json
  } catch {
    return $false
  }
  if ("$($status.state)" -eq 'uploading') { return $true }
  $helper = $status.helper
  if ($helper -and "$($helper.state)" -eq 'working' -and "$($helper.message)" -match 'Posting an export file|Uploading|Assigning capacity|Filling in MercuryGate') { return $true }
  # The rate worker posts export files too (2026-12-10).
  $rates = $status.rates
  if ($rates -and "$($rates.state)" -eq 'working' -and "$($rates.message)" -match 'Posting an export file') { return $true }
  return $false
}

# Waits, at most $MaxSeconds, until no upload is in progress on two checks in a row. Returns the seconds waited.
function Wait-ForUploads([string]$Url = 'http://127.0.0.1:47615/status', [int]$MaxSeconds = 600) {
  $waited = 0
  $quiet = 0
  $told = $false
  while ($waited -lt $MaxSeconds) {
    if (Test-UploadInProgress $Url) {
      $quiet = 0
      if (-not $told) {
        Say ("An upload to Landstar is in progress: waiting for it to finish before restarting the bots (at most {0} minutes)..." -f [math]::Max(1, [int][math]::Round($MaxSeconds / 60.0))) 'Yellow'
        $told = $true
      }
    } else {
      $quiet += 1
      if ($quiet -ge 2) { break }
    }
    Start-Sleep -Seconds 3
    $waited += 3
  }
  if ($told) {
    if ($waited -ge $MaxSeconds) { Say 'Still uploading after the wait: restarting anyway (the bot sends a cut-off file again by itself).' 'Yellow' }
    else { Say ("The upload finished after about {0} seconds." -f $waited) 'Green' }
  }
  return $waited
}

if ($WaitTestUrl) {
  $seconds = Wait-ForUploads $WaitTestUrl 30
  Say ("Wait test: upload in progress now = {0}; waited {1} second(s). Nothing was downloaded or restarted." -f (Test-UploadInProgress $WaitTestUrl), $seconds) 'Cyan'
  exit 0
}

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

# bot/automation-policy.json (the practice / save switches, 2026-12-15) is read by the bots when they start and built into
# the TMS screens: a change to it restarts both, or a switch never takes effect.
$botFiles = @($changed | Where-Object { ($_ -like 'bot/*' -and $_ -notlike '*.test.js' -and $_ -like '*.js') -or $_ -eq 'bot/automation-policy.json' })
$serverFiles = @($changed | Where-Object { $_ -in @('vite.config.js', 'package.json', 'index.html', 'TMS Server.bat', 'bot/automation-policy.json') -or $_ -like 'api/*' -or $_ -like 'src/*' -or $_ -like 'public/*' })
$botScripts = 'upload\.js|helper\.js|removal\.js|rates\.js|refresh-bot\.js|email-bot\.js|chat-bot\.js'
# Only the bots that use a changed file are restarted (Daniel 2026-12-16: "Do the fewer bot restarts"): bot\restart-plan.js
# follows each bot's require lines. If it cannot answer, every bot is restarted as before.
if ($botFiles.Count) {
  try {
    $plan = @(& node (Join-Path $root 'bot\restart-plan.js') @botFiles 2>$null | Where-Object { $_ -match '^[\w.-]+\.js$' })
    if ($LASTEXITCODE -eq 0) {
      if ($plan.Count) {
        $botScripts = ($plan | ForEach-Object { [regex]::Escape($_) }) -join '|'
        Say ("Bots that use the changed files: {0}" -f ($plan -join ', ')) 'Gray'
      } else {
        $botScripts = ''
        Say 'No running bot uses the changed bot files: no bot is restarted.' 'Gray'
      }
    }
  } catch { Say 'Could not work out which bots use the changes: restarting all of them.' 'Yellow' }
}
# The watchdog is only restarted when its own file changed (2026-12-07: an update stopped it with
# the bots and the TMS server, and nothing came back for 11 minutes, until the keeper task). A running
# watchdog starts the bots and the TMS server again by itself within about a minute.
# ...or the update check it runs inside itself (bot/self-update.js, 2026-12-14).
if (($changed -contains 'bot/watchdog.js') -or ($changed -contains 'bot/self-update.js')) { $botScripts = if ($botScripts) { $botScripts + '|watchdog\.js' } else { 'watchdog\.js' } }
if ($botFiles.Count -and $botScripts) {
  # bot\update-hold.json asks the bots not to start another file while this waits (bot\update-hold.js);
  # the file in progress is finished first, so no upload is cut off in the middle.
  $holdFile = Join-Path $root 'bot\update-hold.json'
  try {
    Set-Content -Path $holdFile -Value ('{"at":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + '}') -Encoding ASCII
    [void](Wait-ForUploads)
    Say 'Bot files changed: restarting the bots that use them (the watchdog starts them again in about a minute; they sign in by themselves).' 'Yellow'
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match $botScripts } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  } finally {
    Remove-Item -Path $holdFile -Force -ErrorAction SilentlyContinue
  }
}
# The email bot also loads TMS library files (src/lib, api/_lib: settlements, emails). 2026-12-06:
# a settlement change reached the TMS but not the email bot, which kept the old one until restarted.
$emailBotFiles = @($changed | Where-Object { ($_ -like 'src/lib/*' -or $_ -like 'api/_lib/*') -and $_ -notlike '*.test.js' })
if ($emailBotFiles.Count -and -not ($botFiles.Count -and $botScripts -match 'email-bot')) {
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
