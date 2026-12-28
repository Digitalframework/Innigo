import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';

test('Datei auswählen loads all three room photos', async ({ page, headless }) => {
  await page.route('**/token', route => route.fulfill({
    json: { accessToken: 'playwright.e30.test', expiresIn: 3600, roles: [] },
  }));
  await page.goto('/designer');

  const files = ['room1.jpeg', 'room2.jpeg', 'room3.jpeg'].map(name =>
    resolve('public', 'playwright', name),
  );
  if (!headless) await page.waitForTimeout(2_000);
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'camera Datei auswählen', exact: true }).click();
  await (await chooser).setFiles(files);

  await expect(page.getByAltText('Hochgeladenes Raumbild')).toBeVisible();
  await expect(page.getByAltText('Weitere Ansicht des Raums')).toHaveCount(2);

  // Leave the previews visible for manual inspection in headed runs.
  if (!headless) await page.waitForTimeout(10_000);
});
