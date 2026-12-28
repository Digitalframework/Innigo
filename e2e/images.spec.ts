import { test, expect } from '@playwright/test';

test('Bilder opens a saved image in the Designer and supports removal', async ({ page }) => {
  const id = 'a0d4f5d6-0aa1-4567-9632-77e9c32aa839';
  let deleted = false;
  await page.route('**/auth/**', route => route.fulfill({
    json: { accessToken: 'playwright.e30.test', expiresIn: 3600, roles: ['USER'], tokenBalance: 100 },
  }));
  await page.route('**/api/generated-images**', route => {
    const req = route.request();
    expect(req.headers()['authorization']).toBe('Bearer playwright.e30.test');
    if (req.url().endsWith('/content')) {
      return route.fulfill({ path: 'public/landing/hero-after.jpg', contentType: 'image/jpeg' });
    }
    if (req.method() === 'DELETE') {
      expect(req.url()).toContain('/' + id);
      deleted = true;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: deleted ? [] : [{ id, createdAt: '2026-12-28T10:00:00Z' }] });
  });
  await page.goto('/profil');
  const link = page.getByRole('link', { name: 'Bilder', exact: true });
  await link.click();
  await expect(page).toHaveTitle('Modio — Bilder');
  await page.locator('.tile').click();
  await expect(page.getByAltText('Generierter Raum')).toBeVisible();
  await page.getByText('Im Designer öffnen').click();
  await expect(page.getByAltText('Hochgeladenes Raumbild')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await link.click();
  await page.locator('.tile').click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Löschen' }).click();
  await expect(page.getByText('Noch keine Bilder')).toBeVisible();
  expect(deleted).toBe(true);
});
