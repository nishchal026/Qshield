<#
.SYNOPSIS
  Stops the processes started by scripts\start-demo.ps1, and only those.

.DESCRIPTION
  Reads .qshield\demo\pids.json and stops each recorded process tree, but only if the process with that id is
  still the one the start script launched (same start time), so a reused process id is never stopped.
  Data and credentials are left untouched.
#>
param([string]$StateDir = '.qshield\demo')
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Dir = if ([System.IO.Path]::IsPathRooted($StateDir)) { $StateDir } else { Join-Path $Root $StateDir }
$PidFile = Join-Path $Dir 'pids.json'
if (-not (Test-Path $PidFile)) { Write-Host '[qshield-demo] No running demo recorded.'; exit 0 }

# Windows PowerShell 5.1 emits a JSON array as one object: pipe it through ForEach-Object to unroll the entries.
$entries = @((Get-Content -Raw $PidFile | ConvertFrom-Json) | ForEach-Object { $_ })
foreach ($e in $entries) {
  $p = Get-Process -Id $e.pid -ErrorAction SilentlyContinue
  if (-not $p) { Write-Host "[qshield-demo] $($e.name) (pid $($e.pid)) is not running."; continue }
  # Exact match on the recorded start time (round-trip format), so a reused process id is never stopped.
  $recorded = if ($e.started -is [datetime]) { $e.started.ToString('o') } else { [string]$e.started }
  if ($p.StartTime.ToString('o') -ne $recorded) {
    Write-Host "[qshield-demo] pid $($e.pid) now belongs to another program; not stopping it."
    continue
  }
  & taskkill.exe /PID $e.pid /T /F | Out-Null
  Write-Host "[qshield-demo] Stopped $($e.name) (pid $($e.pid))."
}
Remove-Item -LiteralPath $PidFile
