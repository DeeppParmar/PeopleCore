# PeopleCore System Architecture

```mermaid
flowchart LR
  User["Browser (Next.js App Router)"] --> Caddy["Caddy Reverse Proxy (TLS)"]
  Caddy --> Web["web (Next.js :3000)"]
  Caddy --> Api["api (Express TS :4000)"]
  Web --> Api
  Api --> Pg["PostgreSQL 16 (btree_gist, pg_trgm)"]
  Api --> Redis["Redis 7 (BullMQ)"]
  Api --> Minio["MinIO Private Bucket"]
  Api --> PyPay["py/payroll (FastAPI :8001, stateless)"]
  Api --> PyAn["py/analytics (FastAPI :8002, stateless)"]
  Worker["worker (BullMQ + Outbox)"] --> Pg
  Worker --> Redis
  Worker --> Mail["Mailpit SMTP (.ics + notifications)"]
  Prom["Prometheus + Grafana"] --> Api
```
