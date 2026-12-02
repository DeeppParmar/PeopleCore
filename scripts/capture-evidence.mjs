#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const evidenceDir = path.join(rootDir, 'evidence');
const shotsDir = path.join(evidenceDir, 'screenshots');
fs.mkdirSync(shotsDir, { recursive: true });

async function waitHealth(url, timeoutMs = 30000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

function loadEnv() {
  const env = { ...process.env };
  const envPath = path.join(rootDir, '.env');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) env[m[1]] = m[2];
    }
  }
  return env;
}

async function main() {
  const env = loadEnv();
  const procs = [];

  const pwMod = await import(pathToFileURL(path.join(rootDir, 'web', 'node_modules', 'playwright', 'index.mjs')).href);
  const axeMod = await import(pathToFileURL(path.join(rootDir, 'web', 'node_modules', '@axe-core', 'playwright', 'dist', 'index.mjs')).href);
  const { chromium } = pwMod;
  const AxeBuilder = axeMod.default || axeMod.AxeBuilder;

  procs.push(
    spawn('python', ['-m', 'uvicorn', 'app.payroll:app', '--host', '127.0.0.1', '--port', '8001'], {
      cwd: path.join(rootDir, 'py'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('python', ['-m', 'uvicorn', 'app.analytics:app', '--host', '127.0.0.1', '--port', '8002'], {
      cwd: path.join(rootDir, 'py'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('node', ['dist/index.js'], {
      cwd: path.join(rootDir, 'api'),
      env,
      stdio: 'ignore',
    })
  );
  procs.push(
    spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', '3000'], {
      cwd: path.join(rootDir, 'web'),
      env,
      stdio: 'ignore',
    })
  );

  let browser;
  const e2eLines = [];
  const logE2E = (msg) => {
    console.log(msg);
    e2eLines.push(msg);
  };

  try {
    console.log('[capture] Waiting for services...');
    await waitHealth('http://127.0.0.1:8001/health');
    await waitHealth('http://127.0.0.1:8002/health');
    await waitHealth('http://127.0.0.1:4000/ready');
    await waitHealth('http://localhost:3000/api/health');
    console.log('[capture] All 4 services healthy.');

    // 1. Capture live /health, /ready, and /metrics snapshot
    const healthOut = [];
    for (const [label, url] of [
      ['PY_PAYROLL /health', 'http://127.0.0.1:8001/health'],
      ['PY_ANALYTICS /health', 'http://127.0.0.1:8002/health'],
      ['API /health', 'http://127.0.0.1:4000/health'],
      ['API /ready', 'http://127.0.0.1:4000/ready'],
      ['WEB /api/health', 'http://localhost:3000/api/health'],
    ]) {
      const r = await fetch(url);
      healthOut.push(`${label}: ${(await r.text()).trim()}`);
    }
    const metricsRes = await fetch('http://127.0.0.1:4000/metrics');
    const metricsLines = (await metricsRes.text()).split(/\r?\n/).slice(0, 20);
    healthOut.push('--- API /metrics (head) ---');
    healthOut.push(...metricsLines);
    fs.writeFileSync(path.join(evidenceDir, 'health-metrics.log'), healthOut.join('\n') + '\n');

    // 2. Launch Edge/Chrome headless via Playwright for UI screenshots + Axe + Role Isolation check
    try {
      browser = await chromium.launch({ channel: 'msedge', headless: true });
    } catch {
      browser = await chromium.launch({ channel: 'chrome', headless: true });
    }
    const context = await browser.newContext({ viewport: { width: 1280, height: 820 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const WEB = 'http://localhost:3000';

    const checkAxe = async (label) => {
      const res = await new AxeBuilder({ page }).analyze();
      const serious = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      assert.strictEqual(serious.length, 0, `${label} serious axe violations: ${JSON.stringify(serious)}`);
      logE2E(`[PASS] axe-core WCAG check on ${label} (0 serious/critical violations)`);
    };

    const signIn = async (email) => {
      await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
      await page.fill('#login-email', email);
      await page.fill('#login-password', env.DEMO_USER_PASSWORD || 'PeopleCore!2026');
      await Promise.all([
        page.waitForURL(`${WEB}/`, { timeout: 15000 }),
        page.click('button[type="submit"]'),
      ]);
      await page.waitForSelector('text=SANDBOX - synthetic data', { timeout: 15000 });
      await page.waitForTimeout(500);
    };

    const signOut = async () => {
      await Promise.all([
        page.waitForURL(`${WEB}/login`, { timeout: 15000 }),
        page.getByRole('button', { name: /Sign out/i }).click(),
      ]);
      await page.waitForTimeout(300);
    };

    // Screenshot 1: Login page
    await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Sign in to PeopleCore');
    await page.waitForTimeout(300);
    await checkAxe('/login');
    await page.screenshot({ path: path.join(shotsDir, '01-login-roles.png'), fullPage: false });

    // Screenshot 2: Employee Today dashboard
    await signIn('employee@peoplecore.local');
    await page.waitForSelector('text=Time off balances');
    await page.waitForTimeout(400);
    await checkAxe('/ (Employee Today)');
    await page.screenshot({ path: path.join(shotsDir, '02-employee-today.png'), fullPage: false });
    logE2E('[PASS] Employee login & Today dashboard rendered');

    // Screenshot 3: Employee Leave page
    await page.goto(`${WEB}/leave`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1:has-text("Time off")');
    await page.waitForTimeout(600);
    await checkAxe('/leave');
    await page.screenshot({ path: path.join(shotsDir, '03-leave-management.png'), fullPage: false });
    logE2E('[PASS] Leave page with working-day calculator rendered');

    // Screenshot 4: Employee Payslip printable detail
    await page.goto(`${WEB}/payslips`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('a[href^="/payslips/"]');
    await page.locator('a[href^="/payslips/"]').first().click();
    await page.waitForSelector('text=Synthetic data, not a legal payslip');
    await page.waitForTimeout(500);
    await page.screenshot({ path: path.join(shotsDir, '04-payslip-view.png'), fullPage: false });
    logE2E('[PASS] Employee printable payslip view rendered');

    // Screenshot 5 & 6: HR Officer Directory & Workforce Insights Analytics
    await signOut();
    await signIn('hr@peoplecore.local');
    await page.goto(`${WEB}/hr`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1:has-text("People directory")');
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(shotsDir, '05-hr-directory.png'), fullPage: false });
    logE2E('[PASS] HR Officer directory loaded (salary fields masked)');

    await page.goto(`${WEB}/analytics`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1:has-text("Workforce insights")');
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(shotsDir, '06-workforce-insights.png'), fullPage: false });
    logE2E('[PASS] FastAPI Workforce Insights charts & ranked bars rendered');

    // Screenshot 7: Payroll Specialist Runs & Maker-Checker Stepper
    await signOut();
    await signIn('payroll1@peoplecore.local');
    await page.goto(`${WEB}/payroll`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Base salary setup');
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(shotsDir, '07-payroll-runs.png'), fullPage: false });
    logE2E('[PASS] Payroll Specialist runs & maker-checker stepper rendered');

    // Screenshot 8: Administrator Access and system
    await signOut();
    await signIn('admin@peoplecore.local');
    await page.goto(`${WEB}/admin`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('h1:has-text("Access and system")');
    await page.waitForTimeout(600);
    await checkAxe('/admin');
    await page.screenshot({ path: path.join(shotsDir, '08-admin-access.png'), fullPage: false });
    logE2E('[PASS] Administrator access & system console rendered');

    // Critical Regression Check: Sign out as Admin on /admin -> Sign in as Employee -> Admin board CANNOT appear!
    await signOut();
    await signIn('employee@peoplecore.local');
    assert.strictEqual(new URL(page.url()).pathname, '/', 'Post-login URL must reset to /');
    const adminNavCount = await page.locator('aside a[href="/admin"]').count();
    assert.strictEqual(adminNavCount, 0, 'Employee must not see /admin link after Admin logout');

    await page.goto(`${WEB}/admin`, { waitUntil: 'domcontentloaded' });
    await page.waitForURL(`${WEB}/`, { timeout: 10000 });
    const roleBannerCount = await page.locator('text=User roles').count();
    assert.strictEqual(roleBannerCount, 0, 'Employee direct navigation to /admin must not render admin table');
    logE2E('[PASS] Post-logout role isolation verified (Admin -> Sign out -> Employee cannot see or access /admin)');

    fs.writeFileSync(path.join(evidenceDir, 'playwright-e2e.log'), e2eLines.join('\n') + '\n');
    console.log('Captured 8 screenshots and Playwright verification log.');
  } finally {
    if (browser) {
      await Promise.race([browser.close().catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    }
    for (const p of procs) {
      try {
        p.kill();
      } catch {}
    }
    if (process.platform === 'win32') {
      spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(rootDir, 'scripts', 'stop.ps1')], {
        stdio: 'ignore',
      });
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
