# PeopleCore Manual Steps Checklist

Items that require human/operator action outside the repository:

1. **GitHub Repository & Branch Protection**
   - Push repository to GitHub (`git-push.bat "chore: initial peoplecore release"`).
   - Enable branch protection on `main`: require pull request reviews (1+ reviewer), require CODEOWNERS approval for `py/payroll/**`, `api/src/services/payroll*`, `api/src/routes/payroll*`, and `db/migrations/**`, and require CI status checks (`lint-and-test`, `migration-validation`, `security-scan`) to pass.
2. **GitHub Environments & Secrets**
   - Create `staging` and `production` environments in GitHub Settings -> Environments.
   - Configure required reviewers (manual approval gate) on `production`.
   - Set `GHCR_TOKEN` (if needed beyond `GITHUB_TOKEN`), `DEPLOY_HOST`, `DEPLOY_USER`, and `DEPLOY_SSH_KEY` secrets.
3. **Cloud VM Provisioning & Volume Encryption**
   - Provision an Ubuntu 24.04 LTS VM with LUKS/cloud-provider encrypted root and data volumes (for Postgres `pgdata` and MinIO `miniodata` encryption at rest).
   - Install Docker Engine + Docker Compose v2 and open inbound ports `80` and `443` only (keep `5432`, `6379`, `9000`, `8001`, `8002` firewalled/private).
4. **Domain, DNS & Automatic HTTPS**
   - Point DNS `A` records for `app.<DOMAIN>` and `api.<DOMAIN>` to the VM public IP.
   - Set `DOMAIN` in `.env` and start `docker compose -f docker-compose.prod.yml up -d` so Caddy provisions Let's Encrypt TLS certificates automatically.
5. **Visual Screenshots & Demo Video**
   - Capture screenshots of key screens (Employee Home, Attendance, Leave, Payroll Stepper, Printable Payslip, Analytics, Admin Audit) and record a short live walkthrough video for assessment submission.
