import client from 'prom-client';

export const metricsRegistry = new client.Registry();
client.collectDefaultMetrics({ register: metricsRegistry });

export const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests processed',
  labelNames: ['method', 'route', 'status'] as const,
  registers: [metricsRegistry],
});

export const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'] as const,
  buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [metricsRegistry],
});

export const jobLastSuccessTimestamp = new client.Gauge({
  name: 'job_last_success_timestamp',
  help: 'Unix timestamp of last successful execution per scheduled job',
  labelNames: ['job_name'] as const,
  registers: [metricsRegistry],
});

export const outboxDeadLetterTotal = new client.Gauge({
  name: 'outbox_dead_letter_total',
  help: 'Current number of dead-lettered outbox events',
  registers: [metricsRegistry],
});
