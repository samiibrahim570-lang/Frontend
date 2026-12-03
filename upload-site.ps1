# Uploads the built frontend to the hosting's wwwroot over FTP (index.html last).
# The password is asked for here and is never saved or put on a command line.
param([string]$FtpHost, [pscredential]$Cred, [ValidateSet('ssl-reqd','ssl')][string]$Tls = 'ssl-reqd')
$src = Join-Path $PSScriptRoot 'dist\fishfeedmill-frontend\browser'
if (-not (Test-Path "$src\index.html")) { Write-Host 'Build not found. Run ng build first.' -ForegroundColor Red; exit 1 }
if (-not $FtpHost) { $FtpHost = Read-Host 'FTP host (from the hosting panel)' }
if (-not $Cred) {
  $u = Read-Host 'FTP username'
  $Cred = New-Object pscredential($u, (Read-Host 'FTP password' -AsSecureString))
}
$FtpHost = $FtpHost.Trim() -replace '^ftps?://', '' -replace '/.*$', ''
$base = "ftp://$FtpHost/wwwroot/"
$OutputEncoding = New-Object Text.UTF8Encoding $false
function Protect-Text($s) { $b = [string][char]92; $s.Replace($b, $b + $b).Replace('"', $b + '"') }
$n = $Cred.GetNetworkCredential()
$login = @("user = `"$(Protect-Text ($Cred.UserName + ':' + $n.Password))`"", $Tls, 'ssl-revoke-best-effort', 'silent', 'show-error', 'connect-timeout = 30')
function Send-Files($files) {
  $cfg = $login + @('fail-early', 'ftp-create-dirs', 'retry = 3')
  foreach ($f in $files) {
    $rel = $f.FullName.Substring($src.Length + 1).Replace('\', '/')
    $cfg += "upload-file = `"$(Protect-Text $f.FullName)`""
    $cfg += "url = `"$base$rel`""
  }
  ($cfg -join "`n") | curl.exe -K - | Out-Null
  return $LASTEXITCODE
}
$list = ($login + @('list-only', "url = `"$base`"")) -join "`n" | curl.exe -K -
if ($LASTEXITCODE -ne 0) { Write-Host "Could not open wwwroot (curl code $LASTEXITCODE). Nothing was uploaded." -ForegroundColor Red; exit 1 }
if ($list -match '\.dll\s*$') { Write-Host 'This is the API site (it has .dll files). Nothing was uploaded.' -ForegroundColor Red; exit 1 }
$all = @(Get-ChildItem $src -Recurse -File)
$index = @($all | Where-Object { $_.FullName -eq "$src\index.html" })
$rest = @($all | Where-Object { $_.FullName -ne "$src\index.html" })
Write-Host "Uploading $($all.Count) files, please wait..."
$code = Send-Files $rest
if ($code -ne 0) { Write-Host "Upload stopped (curl code $code). index.html was not changed. Run this again." -ForegroundColor Red; exit 1 }
$code = Send-Files $index
if ($code -ne 0) { Write-Host "index.html failed (curl code $code). Run this again." -ForegroundColor Red; exit 1 }
Write-Host "Done: $($all.Count) files uploaded." -ForegroundColor Green
