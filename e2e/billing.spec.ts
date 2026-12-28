import { test, expect } from '@playwright/test';

const packages = [
  { tokens: 100, pack: 'SMALL', price: '4,99 €' },
  { tokens: 500, pack: 'MEDIUM', price: '19,99 €' },
  { tokens: 1200, pack: 'LARGE', price: '39,99 €' },
];
const initial = 175;
test.use({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.route('**/auth/**', async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case '/auth/api/token':
        return route.fulfill({
          json: { accessToken: 'playwright.e30.test', expiresIn: 3600, roles: [] },
        });
      case '/auth/login':
        return route.fulfill({ body: '<input name="_csrf" value="test-csrf">' });
      case '/auth/api/tokens/balance':
        return route.fulfill({ json: { tokenBalance: initial } });
      default:
        return route.abort();
    }
  });
  await page.goto('/guthaben');
  await expect(page.locator('.balance-value')).toHaveText('175 Token');
});

test('Guthaben & Tarife compares all packages and plans', async ({ page, headless }) => {
  const cards = page.locator('.token-card');
  await expect(cards.locator('.token-amount')).toHaveText(packages.map((p) => String(p.tokens)));
  await expect(cards.locator('.token-price')).toHaveText(packages.map((p) => p.price));
  await expect(cards.getByRole('button', { name: 'Mit PayPal kaufen' })).toHaveCount(3);
  await expect(page.locator('.plan-name')).toHaveText(['Free', 'Premium', 'Business']);
  await expect(page.locator('.plan-price')).toHaveText([
    '0 € / Monat',
    '19 € / Monat',
    '49 € / Monat',
  ]);
  await expect(page.locator('.plan-card.current button')).toBeDisabled();
  for (const section of ['balance-card', 'token-grid', 'plan-grid']) {
    await expect(page.locator('.' + section)).toHaveScreenshot(section + '.png');
    if (!headless) await page.waitForTimeout(2000);
  }
});

for (const { tokens, pack } of packages.slice(0, 2)) {
  test('PayPal simulation credits ' + tokens + ' tokens', async ({ page, headless }) => {
    const order = 'TEST-' + pack;
    let credited = false;
    await page.route('**/auth/api/tokens/balance', (route) =>
      route.fulfill({ json: { tokenBalance: initial + (credited ? tokens : 0) } }),
    );
    await page.route('**/auth/paypal/create', async (route) => {
      expect(route.request().method()).toBe('POST');
      const form = new URLSearchParams(route.request().postData() ?? '');
      expect(form.get('pack')).toBe(pack);
      expect(form.get('_csrf')).toBe('test-csrf');
      await route.fulfill({ status: 303, headers: { location: '/paypal/success?token=' + order } });
    });
    await page.route('**/auth/paypal/success?*', async (route) => {
      expect(new URL(route.request().url()).searchParams.get('token')).toBe(order);
      expect(credited).toBe(false);
      credited = true;
      await route.fulfill({ status: 303, headers: { location: '/?purchase=ok' } });
    });
    const card = page
      .locator('.token-card')
      .filter({ has: page.getByText(String(tokens), { exact: true }) });
    if (!headless) await page.waitForTimeout(2000);
    await card.getByRole('button', { name: 'Mit PayPal kaufen' }).click();
    await expect(page.getByText(/Zahlung bestätigt/)).toBeVisible();
    await expect(page).toHaveURL(/\/guthaben$/);
    await expect(page.locator('.balance-value')).toHaveText(initial + tokens + ' Token');
    await expect(page.locator('.balance-card')).toHaveScreenshot('after-' + tokens + '.png');
    if (!headless) await page.waitForTimeout(10000);
  });
}
