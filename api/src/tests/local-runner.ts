import assert from 'node:assert/strict';
import type { TestHarness } from './harness.js';
import { registerUnitSuite } from './unit.test.js';
import { registerAccessMatrixSuite } from './access-matrix.test.js';
import { registerIntegrationSuite } from './integration.test.js';

interface SuiteRunner {
  name: string;
  register: (h: TestHarness) => void;
}

async function runSuite(suite: SuiteRunner): Promise<{ passed: number; failed: number }> {
  const beforeHooks: Array<() => unknown | Promise<unknown>> = [];
  const afterHooks: Array<() => unknown | Promise<unknown>> = [];
  const tests: Array<{ name: string; fn: () => unknown | Promise<unknown> }> = [];

  const harness: TestHarness = {
    describe: (_name, fn) => fn(),
    it: (name, fn) => tests.push({ name, fn }),
    beforeAll: (fn) => beforeHooks.push(fn),
    afterAll: (fn) => afterHooks.push(fn),
    expect: (actual: unknown, label?: string) => ({
      toBe: (expected: unknown) => assert.strictEqual(actual, expected, label),
      notToBe: (expected: unknown) => assert.notStrictEqual(actual, expected, label),
      toEqual: (expected: unknown) => assert.deepStrictEqual(actual, expected, label),
      toBeDefined: () => assert.notStrictEqual(actual, undefined, label),
      toBeGreaterThan: (n: number) => assert.ok(Number(actual) > n, `${label ?? ''} expected ${actual} > ${n}`),
      toBeGreaterThanOrEqual: (n: number) => assert.ok(Number(actual) >= n, `${label ?? ''} expected ${actual} >= ${n}`),
      toContain: (sub: string) => assert.ok(String(actual).includes(sub), `${label ?? ''} expected "${actual}" to contain "${sub}"`),
      toMatch: (re: RegExp) => assert.match(String(actual), re, label),
      toThrow: () => assert.throws(actual as () => unknown),
    }),
  };

  suite.register(harness);
  console.log(`\n=== Suite: ${suite.name} ===`);
  for (const h of beforeHooks) await h();

  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`  PASS: ${t.name}`);
    } catch (err) {
      failed++;
      console.error(`  FAIL: ${t.name}`, err);
    }
  }

  for (const h of afterHooks) await h();
  return { passed, failed };
}

async function main() {
  const suites: SuiteRunner[] = [
    { name: 'Unit Rules & Timezones', register: registerUnitSuite },
    { name: 'RBAC Access Matrix (79 routes x 5 roles + Unauth)', register: registerAccessMatrixSuite },
    { name: 'Integration, Concurrency & Failure Paths', register: registerIntegrationSuite },
  ];

  let totalPassed = 0;
  let totalFailed = 0;
  for (const s of suites) {
    const res = await runSuite(s);
    totalPassed += res.passed;
    totalFailed += res.failed;
  }

  console.log(`\nAPI Test Summary: ${totalPassed}/${totalPassed + totalFailed} passed`);
  if (totalFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
