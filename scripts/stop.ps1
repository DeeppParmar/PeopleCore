$ErrorActionPreference = 'SilentlyContinue'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (Get-Command docker -ErrorAction SilentlyContinue) {
  docker info | Out-Null
  if ($LASTEXITCODE -eq 0) {
    docker compose down
    exit 0
  }
}

foreach ($port in @(3000, 4000, 8001, 8002)) {
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  foreach ($c in $conns) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
  }
}
Write-Host "Stopped PeopleCore local services (ports 3000, 4000, 8001, 8002)."
