export interface Expectation {
  toBe(expected: unknown): void;
  notToBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeDefined(): void;
  toBeGreaterThan(n: number): void;
  toBeGreaterThanOrEqual(n: number): void;
  toContain(sub: string): void;
  toMatch(re: RegExp): void;
  toThrow(): void;
}

export interface TestHarness {
  describe(name: string, fn: () => void): void;
  it(name: string, fn: () => unknown | Promise<unknown>): void;
  beforeAll(fn: () => unknown | Promise<unknown>): void;
  afterAll(fn: () => unknown | Promise<unknown>): void;
  expect(actual: unknown, label?: string): Expectation;
}
