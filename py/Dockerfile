# Single multi-stage image for both Python services: app.payroll:app & app.analytics:app
FROM python:3.12-slim AS builder
WORKDIR /app
COPY py/requirements.txt ./
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

FROM python:3.12-slim AS runner
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
RUN groupadd -r appgroup && useradd -r -g appgroup appuser
COPY --from=builder /install /usr/local
COPY py/app ./app
USER appuser
EXPOSE 8001 8002
CMD ["uvicorn", "app.payroll:app", "--host", "0.0.0.0", "--port", "8001"]
