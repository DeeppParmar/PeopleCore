# PeopleCore Production-Like VM Deployment Guide

## 1. Prerequisites
- Linux VM (Ubuntu 24.04 LTS) with encrypted root/data volumes (LUKS or cloud KMS disk encryption).
- Docker Engine 26+ and Docker Compose v2.
- DNS `A` records pointing `app.<DOMAIN>` and `api.<DOMAIN>` to the VM IP.
- Open inbound TCP ports `80` and `443` only (firewall `5432`, `6379`, `9000`, `8001`, `8002`).

## 2. Configuration & Secrets
1. Clone repository and copy `.env.prod.example` to `.env`. Set `DOMAIN=your-domain.com` and `IMAGE_TAG=<git-sha>`.
2. Populate `./secrets/` files (`db_password.txt`, `db_url.txt`, `jwt_secret.txt`, `jwt_refresh_secret.txt`, `py_service_token.txt`, `minio_secret_key.txt`, `backup_key.txt`) with 32+ byte random strings (`chmod 600 secrets/*`).

## 3. Launch, Migrate & Verify
```bash
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml exec -T api node dist/db/migrate.js
curl -fsS https://api.$DOMAIN/ready
```

## 4. Backups & Monitoring
- Schedule daily encrypted backups via `backup.bat` / `scripts/backup-restore.mjs backup` and verify restores monthly with `restore.bat`.
- Prometheus scrapes `api:4000/metrics` and evaluates `infra/prometheus/alerts.yml` (`ScheduledJobStale`, `HighApi5xxRate`, `ApiReadinessDown`); Grafana loads `infra/grafana/dashboards/peoplecore.json`.
