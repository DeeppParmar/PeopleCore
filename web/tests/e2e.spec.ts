import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('login, employee home, leave, and accessibility check (0 serious violations)', async ({ page }) => {
  await page.goto('/login');
  const loginAxe = await new AxeBuilder({ page }).analyze();
  const seriousLogin = loginAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(seriousLogin).toEqual([]);

  await page.fill('#login-email', 'employee@peoplecore.local');
  await page.fill('#login-password', 'PeopleCore!2026');
  await page.click('button[type="submit"]');
  await page.waitForURL('**/');

  await expect(page.getByText('SANDBOX - synthetic data')).toBeVisible();
  const homeAxe = await new AxeBuilder({ page }).analyze();
  const seriousHome = homeAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(seriousHome).toEqual([]);

  await page.goto('/leave');
  await expect(page.getByRole('heading', { name: 'Time off' })).toBeVisible();
  const leaveAxe = await new AxeBuilder({ page }).analyze();
  expect(leaveAxe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});
