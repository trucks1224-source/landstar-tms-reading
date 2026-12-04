# Saves this computer's Landstar sign-in for the bots (Daniel 2026-12-04: "keep my bots logged in at
# all times", option 3). Run by "Save Landstar Sign-in.bat" on the BOT computer.
#   - You type the User-ID and password here (the password is not shown while you type).
#   - The password is encrypted by Windows (DPAPI): only your Windows account on THIS computer can
#     unlock it. It is saved in bot\landstar-login.json, which never goes to GitHub.
#   - The bots type it only into Landstar's own login page (bot\landstar-login.js), one bot at a
#     time, and stop for good if Landstar refuses it (no account lockouts).
#   -Forget deletes the saved sign-in.
param([switch]$Forget)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$file = Join-Path $root 'bot\landstar-login.json'
$state = Join-Path $root 'bot\landstar-login-state.json'
function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }

if ($Forget) {
  Remove-Item $file, $state -ErrorAction SilentlyContinue
  Say 'The saved Landstar sign-in is deleted. The bots ask you to sign in again when Landstar wants it.' 'Green'
  exit 0
}

Say '=== Save the Landstar sign-in for the bots ===' 'Cyan'
Say 'Type the Landstar User-ID and password the bots use (the same ones you type in a bot window).'
Say 'The password is encrypted by Windows and only works on this computer, for your Windows account.'
Say ''
$user = (Read-Host 'Landstar User-ID').Trim()
if (-not $user) { Say 'No User-ID typed. Nothing was saved.' 'Red'; exit 1 }
$first = Read-Host 'Landstar password' -AsSecureString
$second = Read-Host 'Type the password again' -AsSecureString
$plain = { param($s) $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }
if ((& $plain $first) -ne (& $plain $second)) { Say 'The two passwords are different. Nothing was saved; run it again.' 'Red'; exit 1 }
if (-not (& $plain $first)) { Say 'No password typed. Nothing was saved.' 'Red'; exit 1 }

$saved = [ordered]@{
  user = $user
  password = ($first | ConvertFrom-SecureString)
  savedAt = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
  note = 'Encrypted by Windows (DPAPI) for this Windows account on this computer only. Made by new-pc\save-login.ps1.'
}
[IO.File]::WriteAllText($file, ($saved | ConvertTo-Json), (New-Object System.Text.UTF8Encoding($false)))
# A fresh save clears an earlier "Landstar refused the saved sign-in" stop.
Remove-Item $state -ErrorAction SilentlyContinue
Say ''
Say "Saved for User-ID $user. From now on the bots sign in by themselves when Landstar asks." 'Green'
Say 'If Landstar ever refuses it (password changed), the bots stop and ask you; run this again with the new password.' 'Yellow'
