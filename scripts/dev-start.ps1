<#
  Starts the MicroLIMS API and the Vite frontend for local development.

  The MFA encryption key is generated once and stored OUTSIDE the repository
  (%LOCALAPPDATA%\MicroLIMS\mfa-dev-key.txt) so it stays stable between runs.
  A different key would make already-enrolled MFA credentials undecryptable.
  Development use only. Never use this key outside your local machine.

  Usage:  powershell -File scripts\dev-start.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# --- MFA key (create once, reuse afterwards) ---
$keyDir  = Join-Path $env:LOCALAPPDATA 'MicroLIMS'
$keyFile = Join-Path $keyDir 'mfa-dev-key.txt'
if (-not (Test-Path $keyFile)) {
    New-Item -ItemType Directory -Force $keyDir | Out-Null
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    [Convert]::ToBase64String($bytes) | Set-Content -Path $keyFile -NoNewline
    Write-Host "Generated new MFA dev key at $keyFile"
}
$mfaKey = (Get-Content $keyFile -Raw).Trim()

# --- Frontend in its own window ---
$frontend = Join-Path $root 'frontend'
if (-not (Test-Path (Join-Path $frontend 'node_modules'))) {
    Write-Host 'Installing frontend dependencies...'
    Push-Location $frontend; npm ci; Pop-Location
}
Start-Process powershell -WorkingDirectory $frontend -ArgumentList '-NoExit', '-Command', 'npm run dev'

# --- API in this window (child processes inherit these env vars) ---
$env:Mfa__ActiveKeyId = 'dev-k1'
${env:Mfa__EncryptionKeys__dev-k1} = $mfaKey
Set-Location (Join-Path $root 'backend\MicroLIMS.API')
dotnet run
