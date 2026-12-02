$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=== PeopleCore Setup ==="

# 1. Generate gitignored secrets/ files if missing
$SecretsDir = Join-Path $Root "secrets"
if (-not (Test-Path $SecretsDir)) { New-Item -ItemType Directory -Path $SecretsDir | Out-Null }

function New-RandomSecret {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  return (($bytes | ForEach-Object { $_.ToString("x2") }) -join "")
}

$dbPassFile = Join-Path $SecretsDir "db_password.txt"
if (-not (Test-Path $dbPassFile)) { Set-Content $dbPassFile (New-RandomSecret) -NoNewline }
$dbPass = (Get-Content $dbPassFile -Raw).Trim()

$dbUrlFile = Join-Path $SecretsDir "db_url.txt"
if (-not (Test-Path $dbUrlFile)) { Set-Content $dbUrlFile "postgres://peoplecore:$dbPass@postgres:5432/peoplecore" -NoNewline }

foreach ($name in @("jwt_secret.txt", "jwt_refresh_secret.txt", "py_service_token.txt", "minio_secret_key.txt", "backup_key.txt")) {
  $p = Join-Path $SecretsDir $name
  if (-not (Test-Path $p)) { Set-Content $p (New-RandomSecret) -NoNewline }
}

if (-not (Test-Path (Join-Path $Root ".env"))) {
  Copy-Item (Join-Path $Root ".env.example") (Join-Path $Root ".env")
  Write-Host "[Setup] Created .env from .env.example"
}

# 2. Check Docker availability
$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try {
    docker info | Out-Null
    if ($LASTEXITCODE -eq 0) { $dockerOk = $true }
  } catch { $dockerOk = $false }
}

if ($dockerOk) {
  Write-Host "[Setup] Docker Desktop detected. Starting containers..."
  docker compose up -d --build
  if ($LASTEXITCODE -ne 0) { exit 1 }
  Write-Host "[Setup] Waiting for API readiness..."
  for ($i = 0; $i -lt 30; $i++) {
    try {
      $r = Invoke-RestMethod "http://127.0.0.1:4000/ready" -TimeoutSec 2
      if ($r.status -eq "ok") { break }
    } catch {}
    Start-Sleep -Seconds 2
  }
  docker compose exec -T api node dist/db/migrate.js
  docker compose exec -T api node dist/db/seed.js
  Write-Host "[Setup] Docker setup complete."
  exit 0
}

Write-Host "[Setup] Docker not available; configuring local Windows runtime (Node 22 + Python Uvicorn + PGlite)..."
$envPath = Join-Path $Root ".env"
$envRaw = Get-Content $envPath -Raw
$envRaw = $envRaw -replace 'DATABASE_URL=postgres://[^\r\n]+', 'DATABASE_URL=pglite://./.local-pglite'
Set-Content $envPath $envRaw -NoNewline

Push-Location (Join-Path $Root "api")
if (-not (Test-Path "node_modules")) {
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
}
npm run migrate
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
npm run seed
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Push-Location (Join-Path $Root "web")
if (-not (Test-Path "node_modules")) {
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
}
if (Test-Path "src/app/page.tsx") {
  if (-not (Test-Path ".next/BUILD_ID")) {
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
  }
}
Pop-Location

Write-Host "[Setup] Checking Python dependencies..."
python -c "import fastapi, uvicorn, pydantic, httpx, pytest" 2>$null
if ($LASTEXITCODE -ne 0) {
  python -m pip install -r (Join-Path $Root "py\requirements.txt")
  if ($LASTEXITCODE -ne 0) { exit 1 }
}

Write-Host "[Setup] Complete!"
