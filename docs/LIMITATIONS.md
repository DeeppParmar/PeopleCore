# PeopleCore Known Limitations & Mocks

1. **Synthetic Data & Tax Rules (`MOCK` / Sandbox Only)**
   - All employee profiles, personal details, bank account tokens (`BANK-SYNTH-*`), and progressive tax slabs are synthetic.
   - Payroll rule sets are explicitly labeled `"Synthetic rules - not real tax law"`, and payslips carry the footer `"Synthetic data, not a legal payslip"`.

2. **MOCK Bank Export (`MOCKBANK v1`)**
   - **MOCK**: Bank file generation (`api/src/services/bankExportService.ts` and `api/src/routes/exports.ts`) produces a synthetic `MOCKBANK v1` CSV whose header states `"NOT A REAL BANKING INSTRUCTION"`. No real banking API or payment rail is integrated.

3. **Email & Calendar Sandbox (Mailpit / Local File Fallback)**
   - **MOCK**: Emails and `.ics` calendar invites are sent to Mailpit SMTP (`localhost:1025`) in Docker or logged to `.local-mail/` when running without Docker. No external email provider is wired.

4. **Object Storage (MinIO / Local Storage Fallback)**
   - Private document uploads and bank export batches use MinIO S3 in Docker Compose or `.local-storage/` with HMAC-signed 60-second download tokens when MinIO is offline locally.

5. **Leave Granularity**
   - Leave requests operate at full working-day granularity only (no half-day or hourly leave).

6. **Encryption at Rest**
   - Application-level backups (`backup.bat`) use AES-256 encryption. Database and MinIO volume encryption at rest relies on VM disk/volume encryption (see `docs/MANUAL_STEPS.md`).
