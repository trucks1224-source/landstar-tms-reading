# Bots on one computer, the TMS window on another (Daniel 2026-12-04).
#   -Role bot   (new-pc\Allow Main Computer.bat, on the BOT computer)
#       TMS_SERVE_LAN=1 in .env, a firewall rule for ports 5173 + 47615 (home network only),
#       saves this computer's name and address in the cloud (team_data 'botComputer'),
#       restarts the TMS server and the bots so they listen on the home network.
#   -Role main  (new-pc\Connect Main Computer.bat, on the MAIN computer)
#       finds the bot computer (cloud), forwards 127.0.0.1:5173 and :47615 to it, and keeps the
#       forward up to date at every sign-in (task "Landstar Bot Computer Link"). The TMS window
#       there keeps opening http://127.0.0.1:5173 as before.
#   -Role main -Quiet   (that sign-in task)
param([ValidateSet('bot', 'main')][string]$Role = 'bot', [switch]$Quiet)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ports = 5173, 47615
function Say($text, $color = 'Gray') { if (-not $Quiet) { Write-Host $text -ForegroundColor $color } }

# Supabase from .env (same keys the TMS uses). -UserAgent: Supabase refuses the secret key from
# anything that looks like a browser, and PowerShell's default User-Agent does (2026-12-04).
$envFile = Join-Path $root '.env'
if (-not (Test-Path $envFile)) { Say "No .env in $root." 'Red'; exit 1 }
$vars = @{}
Get-Content $envFile | ForEach-Object { if ($_ -match '^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$') { $vars[$Matches[1]] = $Matches[2].Trim('"', "'") } }
$api = "$($vars.SUPABASE_URL.TrimEnd('/'))/rest/v1/team_data"
$headers = @{ apikey = $vars.SUPABASE_SERVICE_ROLE_KEY; Authorization = "Bearer $($vars.SUPABASE_SERVICE_ROLE_KEY)"; 'Content-Type' = 'application/json' }

if ($Role -eq 'bot') {
  Say '=== Bot computer: let the main computer in ===' 'Cyan'
  $text = Get-Content $envFile -Raw
  if ($text -notmatch '(?m)^TMS_SERVE_LAN=1') {
    Add-Content -Path $envFile -Value "`r`nTMS_SERVE_LAN=1" -Encoding ascii
    Say 'TMS_SERVE_LAN=1 added to .env.' 'Green'
  }
  Remove-NetFirewallRule -DisplayName 'Landstar TMS (home network)' -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName 'Landstar TMS (home network)' -Direction Inbound -Protocol TCP -LocalPort $ports -RemoteAddress LocalSubnet -Action Allow -Profile Any | Out-Null
  Say 'Firewall: the home network may reach the TMS (5173) and the bots (47615); nobody else.' 'Green'
  $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
  $value = @{ name = $env:COMPUTERNAME; ip = $ip; at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds() } | ConvertTo-Json -Compress
  $body = @(@{ key = 'botComputer'; value = $value; updated_at = (Get-Date).ToUniversalTime().ToString('o') }) | ConvertTo-Json -Compress
  if ($body -notmatch '^\[') { $body = "[$body]" }
  Invoke-RestMethod -UserAgent 'LandstarTMS-bot' -Method Post -Uri "$($api)?on_conflict=key" -Headers ($headers + @{ Prefer = 'resolution=merge-duplicates' }) -Body $body | Out-Null
  Say "This computer: $env:COMPUTERNAME ($ip). Saved for the main computer." 'Green'
  # Restart the TMS server and the bots so they listen on the home network; the watchdog (or the
  # sign-in starter) brings them back within a minute.
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'vite|upload\.js|helper\.js|removal\.js|rates\.js|refresh-bot\.js|email-bot\.js|chat-bot\.js|watchdog\.js' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath (Join-Path $root 'Start At Sign-in.bat') -WorkingDirectory $root -WindowStyle Minimized
  Say 'TMS and bots restarting (about a minute). Now run "Connect Main Computer" on the main computer.' 'Yellow'
  exit 0
}

# --- main computer -------------------------------------------------------------
$row = Invoke-RestMethod -UserAgent 'LandstarTMS-bot' -Uri "$($api)?key=eq.botComputer&select=value" -Headers $headers
if (-not $row) { Say 'The bot computer is not set up yet: run "Allow Main Computer" on it first.' 'Red'; exit 1 }
$bot = $row[0].value | ConvertFrom-Json
# Its current address: by name first (survives a new address), else the one it saved.
$target = $bot.ip
try { $byName = (Resolve-DnsName $bot.name -Type A -ErrorAction Stop | Where-Object { $_.IPAddress } | Select-Object -First 1).IPAddress; if ($byName) { $target = $byName } } catch { }
Say "Bot computer: $($bot.name) at $target" 'Cyan'
Set-Service iphlpsvc -StartupType Automatic -ErrorAction SilentlyContinue
Start-Service iphlpsvc -ErrorAction SilentlyContinue
foreach ($port in $ports) {
  & netsh interface portproxy delete v4tov4 listenport=$port listenaddress=127.0.0.1 2>$null | Out-Null
  & netsh interface portproxy add v4tov4 listenport=$port listenaddress=127.0.0.1 connectport=$port connectaddress=$target | Out-Null
}
Say 'Forwarding 127.0.0.1:5173 (TMS) and :47615 (bots) to the bot computer.' 'Green'
if (-not $Quiet) {
  $task = 'Landstar Bot Computer Link'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$($MyInvocation.MyCommand.Path)`" -Role main -Quiet"
  $trigger = New-ScheduledTaskTrigger -AtLogOn
  $trigger.Delay = 'PT20S'
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -RunLevel Highest -Description 'Points 127.0.0.1:5173 and :47615 at the Landstar bot computer (its address can change).' -Force | Out-Null
  Say "Task '$task' keeps it pointed right at every sign-in." 'Green'
  try {
    $info = Invoke-RestMethod http://127.0.0.1:5173/api/server-info -TimeoutSec 10
    if ($info.exportsToServer) { Say "Connected: the TMS here now runs on $($info.computer). Open the Landstar TMS window." 'Green' }
    else { Say "Connected to $($info.computer), but it does not have TMS_SERVE_LAN=1 yet: run Allow Main Computer there." 'Yellow' }
  } catch { Say 'Could not reach the bot computer TMS yet. Wait a minute (it may be restarting) and run this again.' 'Yellow' }
}
