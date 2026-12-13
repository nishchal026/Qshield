<#
.SYNOPSIS
  Starts the local QShield demo: the API on 127.0.0.1 plus two development frontends (enterprise and supplier).

.DESCRIPTION
  Local development only. Never deploys anything, never contacts external services, never changes the PowerShell
  execution policy, and never prints a credential.

  - Checks Node.js >= 22.13 and that the dependencies are installed (run npm.cmd ci yourself, or pass -Install).
  - Provisions demo credentials once, under .qshield\demo\ (git-ignored):
      api-keys.json              SHA-256 hashes of two local API keys (enterprise and supplier scopes)
      enterprise.token, supplier.token   the tokens themselves (read only by the Vite dev auth proxies)
      passport-signing-key.json  Ed25519 passport signing key (server-side only)
      passport-trust.json        explicit trust store (public key only)
    Existing files are never overwritten.
  - Seeds the FICTIONAL Foray National Bank demo only if the database file does not exist yet. An existing database
    is used unchanged; data is never reset automatically (delete the file yourself to start over).
  - Refuses to start if a port is already in use (it never stops other programs).
  - Starts three minimized windows and records their process ids in .qshield\demo\pids.json; stop them with
    scripts\stop-demo.ps1 (stops only those processes).

  Run:   npm.cmd run demo:start
    or:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-demo.ps1
  (-ExecutionPolicy Bypass applies to that one process only; the machine/user policy is not modified.)

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\start-demo.ps1 -NoBrowser
#>
[CmdletBinding()]
param(
  [string]$Database = 'data\dev-demo.db',
  [string]$StateDir = '.qshield\demo',
  [int]$ApiPort = 3000,
  [int]$WebPort = 5173,
  [int]$SupplierWebPort = 5174,
  [switch]$NoSupplierWorkspace,
  [switch]$Install,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2.0

$Root = Split-Path -Parent $PSScriptRoot
$DemoDir = if ([System.IO.Path]::IsPathRooted($StateDir)) { $StateDir } else { Join-Path $Root $StateDir }
$KeysFile = Join-Path $DemoDir 'api-keys.json'
$EnterpriseToken = Join-Path $DemoDir 'enterprise.token'
$SupplierToken = Join-Path $DemoDir 'supplier.token'
$SigningKey = Join-Path $DemoDir 'passport-signing-key.json'
$TrustFile = Join-Path $DemoDir 'passport-trust.json'
$PidFile = Join-Path $DemoDir 'pids.json'
$DbPath = if ([System.IO.Path]::IsPathRooted($Database)) { $Database } else { Join-Path $Root $Database }

function Write-Step([string]$Message) { Write-Host "[qshield-demo] $Message" }
function Stop-WithError([string]$Message) { Write-Host "[qshield-demo] ERROR: $Message" -ForegroundColor Red; exit 1 }

function Invoke-Npm([string]$WorkDir, [string[]]$NpmArgs) {
  Push-Location $WorkDir
  try {
    & npm.cmd @NpmArgs
    if ($LASTEXITCODE -ne 0) { Stop-WithError "npm.cmd $($NpmArgs[0..1] -join ' ') failed (exit $LASTEXITCODE)." }
  } finally { Pop-Location }
}

function Test-PortInUse([int]$Port) {
  $listener = $null
  try {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Parse('127.0.0.1'), $Port)
    $listener.Start()
    return $false
  } catch { return $true } finally { if ($listener) { $listener.Stop() } }
}

# Environment variables are set for the child processes only and restored afterwards.
$EnvNames = @('HOST', 'PORT', 'CORS_ORIGINS', 'QSHIELD_DB_PATH', 'QSHIELD_API_KEYS_FILE', 'QSHIELD_API_KEYS',
  'QSHIELD_PASSPORT_SIGNING_KEY_FILE', 'QSHIELD_PASSPORT_TRUST_FILE', 'QSHIELD_DEV_TOKEN_FILE', 'QSHIELD_DEV_API_TARGET', 'VITE_API_MODE', 'NODE_ENV')
$SavedEnv = @{}
foreach ($name in $EnvNames) { $SavedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
function Set-ChildEnv([hashtable]$Values) {
  foreach ($name in $EnvNames) { [Environment]::SetEnvironmentVariable($name, $null, 'Process') }
  foreach ($key in $Values.Keys) { [Environment]::SetEnvironmentVariable($key, [string]$Values[$key], 'Process') }
}
function Restore-Env { foreach ($name in $EnvNames) { [Environment]::SetEnvironmentVariable($name, $SavedEnv[$name], 'Process') } }

function Start-DemoProcess([string]$Name, [string]$WorkDir, [string[]]$NpmArgs) {
  $p = Start-Process -FilePath 'npm.cmd' -ArgumentList $NpmArgs -WorkingDirectory $WorkDir -WindowStyle Minimized -PassThru
  return [pscustomobject]@{ name = $Name; pid = $p.Id; started = $p.StartTime.ToString('o') }
}

try {
  # 1. Runtime and dependencies
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Stop-WithError 'Node.js is not installed or not on PATH (need >= 22.13).' }
  $nodeVersion = [version]((& node -p 'process.versions.node').Trim())
  if ($nodeVersion -lt [version]'22.13.0') { Stop-WithError "Node.js $nodeVersion found; QShield needs >= 22.13 (built-in node:sqlite)." }
  Write-Step "Node.js $nodeVersion"
  foreach ($dir in @($Root, (Join-Path $Root 'frontend'))) {
    if (-not (Test-Path (Join-Path $dir 'node_modules'))) {
      if (-not $Install) { Stop-WithError "Dependencies are missing in $dir. Run 'npm.cmd ci' there (or rerun with -Install)." }
      Write-Step "Installing locked dependencies in $dir (npm.cmd ci; no upgrades)"
      Invoke-Npm $dir @('ci')
    }
  }

  # 2. Ports (never stops other programs)
  $ports = @($ApiPort, $WebPort)
  if (-not $NoSupplierWorkspace) { $ports += $SupplierWebPort }
  foreach ($port in $ports) { if (Test-PortInUse $port) { Stop-WithError "Port $port on 127.0.0.1 is already in use. Stop that program or pass another port." } }
  if (Test-Path $PidFile) { Write-Step 'Note: a previous demo pid file exists; run scripts\stop-demo.ps1 if those windows are still open.' }

  # 3. Credentials (created once; never printed)
  New-Item -ItemType Directory -Force -Path $DemoDir | Out-Null
  $enterprisePerms = 'graph:read,graph:write,evidence:read,evidence:write,org:admin,plan:read,plan:write,simulation:run,passport:issue,passport:verify,passport:revoke,supplier:invite,discovery:request'
  $supplierPerms = 'graph:read,graph:write,evidence:read,evidence:write,org:admin,plan:read,supplier:respond,evidence:share,passport:issue,passport:verify,passport:revoke'
  if (-not (Test-Path $EnterpriseToken)) {
    Write-Step "Creating the local enterprise API key (token kept in $StateDir, not shown)"
    Invoke-Npm $Root @('run', '--silent', 'auth:create-key', '--', '--tenant', 't-foray', '--org', 'org-foray', '--principal', 'demo-enterprise', '--permissions', $enterprisePerms, '--file', $KeysFile, '--token-file', $EnterpriseToken, '--expires-days', '30')
  }
  if (-not $NoSupplierWorkspace -and -not (Test-Path $SupplierToken)) {
    Write-Step 'Creating the local supplier API key (fictional Helix workspace; token not shown)'
    Invoke-Npm $Root @('run', '--silent', 'auth:create-key', '--', '--tenant', 't-helix', '--org', 'org-helix', '--principal', 'demo-helix', '--type', 'supplier', '--permissions', $supplierPerms, '--file', $KeysFile, '--token-file', $SupplierToken, '--expires-days', '30')
  }
  foreach ($token in @($EnterpriseToken, $SupplierToken)) {
    if ((Test-Path $token) -and ((Get-Item $token).LastWriteTime -lt (Get-Date).AddDays(-28))) {
      Write-Step "Warning: $token is close to its 30-day expiry. Delete .qshield\demo\*.token and api-keys.json to rotate (data is not affected)."
    }
  }
  if (-not (Test-Path $SigningKey)) {
    Write-Step 'Creating the local Ed25519 passport signing key (server-side only)'
    Invoke-Npm $Root @('run', '--silent', 'passport:create-key', '--', '--file', $SigningKey, '--trust-file', $TrustFile, '--issuer', 'qshield-local-demo')
  }

  # 4. Demo data: seeded only into a new database; an existing one is used unchanged
  if (Test-Path $DbPath) {
    Write-Step "Using existing database $DbPath unchanged (delete it yourself to reseed)."
  } else {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $DbPath) | Out-Null
    Write-Step "Seeding the FICTIONAL Foray National Bank demo into $DbPath"
    $seedArgs = @('run', '--silent', 'seed:demo', '--', '--db', $DbPath)
    if (-not $NoSupplierWorkspace) { $seedArgs += '--with-supplier' }
    Invoke-Npm $Root $seedArgs
  }

  # 5. Processes (localhost only)
  $started = @()
  Set-ChildEnv @{ HOST = '127.0.0.1'; PORT = $ApiPort; CORS_ORIGINS = ''; QSHIELD_DB_PATH = $DbPath; QSHIELD_API_KEYS_FILE = $KeysFile
    QSHIELD_PASSPORT_SIGNING_KEY_FILE = $SigningKey; QSHIELD_PASSPORT_TRUST_FILE = $TrustFile }
  $started += Start-DemoProcess 'api' $Root @('run', 'dev')
  $healthy = $false
  for ($i = 0; $i -lt 60 -and -not $healthy; $i++) {
    Start-Sleep -Milliseconds 1000
    try { $healthy = ((Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/health" -TimeoutSec 2).status -eq 'ok') } catch { $healthy = $false }
  }
  if (-not $healthy) { $started | ConvertTo-Json | Set-Content -Encoding ascii $PidFile; Stop-WithError 'The API did not become healthy within 60 s. Check its window; run scripts\stop-demo.ps1 to stop it.' }
  Write-Step "API healthy on http://127.0.0.1:$ApiPort"

  $web = Join-Path $Root 'frontend'
  Set-ChildEnv @{ QSHIELD_DEV_TOKEN_FILE = $EnterpriseToken; QSHIELD_DEV_API_TARGET = "http://127.0.0.1:$ApiPort"; VITE_API_MODE = 'real' }
  $started += Start-DemoProcess 'web-enterprise' $web @('run', 'dev', '--', '--host', '127.0.0.1', '--port', $WebPort, '--strictPort')
  if (-not $NoSupplierWorkspace) {
    Set-ChildEnv @{ QSHIELD_DEV_TOKEN_FILE = $SupplierToken; QSHIELD_DEV_API_TARGET = "http://127.0.0.1:$ApiPort"; VITE_API_MODE = 'real' }
    $started += Start-DemoProcess 'web-supplier' $web @('run', 'dev', '--', '--host', '127.0.0.1', '--port', $SupplierWebPort, '--strictPort')
  }
  $started | ConvertTo-Json | Set-Content -Encoding ascii $PidFile

  Write-Step 'Started (fictional demo data; localhost only):'
  Write-Host "    Enterprise (Foray National Bank): http://127.0.0.1:$WebPort/"
  if (-not $NoSupplierWorkspace) { Write-Host "    Supplier (Helix Core Banking):    http://127.0.0.1:$SupplierWebPort/" }
  Write-Host "    API:                              http://127.0.0.1:$ApiPort/health"
  Write-Host "    Stop:                             powershell -NoProfile -ExecutionPolicy Bypass -File scripts\stop-demo.ps1 -StateDir $StateDir"
  Write-Host "    Credentials stay in $StateDir (never printed; keep them out of git)."
  if (-not $NoBrowser) { Start-Sleep -Seconds 3; Start-Process "http://127.0.0.1:$WebPort/simulation" }
} finally {
  Restore-Env
}
