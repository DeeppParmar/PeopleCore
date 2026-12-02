$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try {
    docker info | Out-Null
    if ($LASTEXITCODE -eq 0) { $dockerOk = $true }
  } catch { $dockerOk = $false }
}

if ($dockerOk) {
  docker compose up -d
  if ($LASTEXITCODE -ne 0) { exit 1 }
} else {
  & (Join-Path $PSScriptRoot "stop.ps1") | Out-Null

  $webNext = Join-Path $Root "web\.next\BUILD_ID"
  if (-not (Test-Path $webNext)) {
    Push-Location (Join-Path $Root "web")
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
    Pop-Location
  }

  $pyDir = Join-Path $Root "py"
  $apiDir = Join-Path $Root "api"
  $webDir = Join-Path $Root "web"
  $envToken = "local-dev-py-service-token-32-chars"
  $envPath = Join-Path $Root ".env"
  if (Test-Path $envPath) {
    $m = Select-String -Path $envPath -Pattern '^PY_SERVICE_TOKEN=(.+)$'
    if ($m) { $envToken = $m.Matches[0].Groups[1].Value.Trim() }
  }

  Start-Process -FilePath "python" -ArgumentList "-m uvicorn app.payroll:app --host 127.0.0.1 --port 8001" -WorkingDirectory $pyDir -WindowStyle Minimized
  Start-Process -FilePath "python" -ArgumentList "-m uvicorn app.analytics:app --host 127.0.0.1 --port 8002" -WorkingDirectory $pyDir -WindowStyle Minimized
  Start-Process -FilePath "node" -ArgumentList "dist/index.js" -WorkingDirectory $apiDir -WindowStyle Minimized
  Start-Process -FilePath "cmd.exe" -ArgumentList "/c npm run start" -WorkingDirectory $webDir -WindowStyle Minimized
}

Write-Host "Waiting for PeopleCore services..."
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  try {
    $p = Invoke-RestMethod "http://127.0.0.1:8001/health" -TimeoutSec 2
    $an = Invoke-RestMethod "http://127.0.0.1:8002/health" -TimeoutSec 2
    $a = Invoke-RestMethod "http://127.0.0.1:4000/health" -TimeoutSec 2
    $w = Invoke-RestMethod "http://127.0.0.1:3000/api/health" -TimeoutSec 2
    if ($p.status -eq "ok" -and $an.status -eq "ok" -and $a.status -eq "ok" -and $w.status -eq "ok") {
      $healthy = $true
      break
    }
  } catch {}
  Start-Sleep -Seconds 1
}

if ($healthy) {
  Write-Host "All services healthy!"
} else {
  Write-Host "Warning: one or more services still warming up."
}

Write-Host ""
Write-Host "URLs:"
Write-Host "  Web UI:            http://localhost:3000"
Write-Host "  API OpenAPI Docs:  http://localhost:4000/docs"
Write-Host "  Payroll Engine:    http://localhost:8001/docs"
Write-Host "  Analytics Service: http://localhost:8002/docs"
Write-Host ""
Write-Host "Demo Logins (Password: PeopleCore!2026):"
Write-Host "  Employee:           employee@peoplecore.local"
Write-Host "  Manager:            manager@peoplecore.local"
Write-Host "  HR Officer:         hr@peoplecore.local"
Write-Host "  Payroll Maker:      payroll1@peoplecore.local"
Write-Host "  Payroll Approver:   payroll2@peoplecore.local"
Write-Host "  Administrator:      admin@peoplecore.local"

try { Start-Process "http://localhost:3000" } catch {}
