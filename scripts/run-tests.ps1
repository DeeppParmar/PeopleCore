$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Evidence = Join-Path $Root "evidence"
if (-not (Test-Path $Evidence)) { New-Item -ItemType Directory -Path $Evidence | Out-Null }

Write-Host "=== PeopleCore Automated Test Suite ==="

$dockerOk = $false
if (Get-Command docker -ErrorAction SilentlyContinue) {
  try {
    docker info | Out-Null
    if ($LASTEXITCODE -eq 0) { $dockerOk = $true }
  } catch { $dockerOk = $false }
}

Write-Host "[1/3] Python pytest, ruff & benchmark..."
Push-Location (Join-Path $Root "py")
python -m ruff check . | Tee-Object -FilePath (Join-Path $Evidence "py-ruff.log")
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
python -m pytest -v | Tee-Object -FilePath (Join-Path $Evidence "py-pytest.log")
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
python benchmark.py | Out-Null
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Write-Host "[2/3] API lint, build & integration/RBAC suites..."
Push-Location (Join-Path $Root "api")
npm run lint
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
if ($dockerOk) {
  docker compose exec -T api npm run test | Tee-Object -FilePath (Join-Path $Evidence "api-tests.log")
} else {
  npx tsx src/tests/local-runner.ts | Tee-Object -FilePath (Join-Path $Evidence "api-tests.log")
}
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Write-Host "[3/3] Web lint, UI checks & build..."
Push-Location (Join-Path $Root "web")
npm run lint
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
npx tsx src/components/local-ui-check.tsx | Tee-Object -FilePath (Join-Path $Evidence "web-tests.log")
if ($LASTEXITCODE -ne 0) { Pop-Location; exit 1 }
Pop-Location

Write-Host "=== ALL TEST SUITES PASSED ==="
