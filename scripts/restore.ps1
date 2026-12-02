$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
node scripts\backup-restore.mjs restore
if ($LASTEXITCODE -ne 0) { exit 1 }
