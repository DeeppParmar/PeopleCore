## Summary
Describe the change and link the relevant issue or assessment ID.

## Governance & Safety Checklist
- [ ] Automated unit/integration/e2e tests added or updated (success, invalid input, authz/boundary, failure path)
- [ ] No secrets, credentials, PII, or salary amounts logged or committed
- [ ] If `db/migrations/` changed: forward-only migration reviewed, `node scripts/migration-lint.mjs --write` updated `CHECKSUMS`, no edited historical migrations
- [ ] If payroll calculation rules changed: golden payroll fixtures (`py/tests/fixtures/`) reviewed and diffed
- [ ] `check.bat` / CI checks pass
