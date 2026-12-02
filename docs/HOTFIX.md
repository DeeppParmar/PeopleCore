# PeopleCore Hotfix Runbook

1. Branch from the latest production release tag (`git checkout -b hotfix/PC-xxx v1.0.0`).
2. Reproduce the defect with a failing unit or integration test first.
3. Apply the minimal forward-only fix:
   - Never edit an already-merged migration in `db/migrations/`; add a new numbered SQL file and run `node scripts/migration-lint.mjs --write`.
   - Any payroll calculation or API payroll change requires `CODEOWNERS` peer review.
4. Run the full verification suite locally (`test.bat`, `demo.bat`, `check.bat`).
5. Open a PR targeting `main`, wait for CI (`lint-and-test`, `security-scan`, `docker-build-push`) to turn green, merge, and tag the patch release (`node scripts/release-notes.mjs` + `git tag v1.0.1`).
6. Trigger `.github/workflows/deploy.yml` with the new immutable image SHA; verify `/ready` on staging, approve `production`, and confirm automatic health checks pass.
