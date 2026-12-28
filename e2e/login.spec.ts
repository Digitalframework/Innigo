import { expect, test } from '@playwright/test';

for (const mode of ['Login', 'Register'] as const) {
  test(`${mode} with email and one-time code opens the Designer`, async ({ page, headless }) => {
    const register = mode === 'Register';
    const details = { firstname: 'Anna', surname: 'Muster', dateOfBirth: '1995-04-15' };
    const email = 'designer@example.test';
    const code = '123456';
    let requested = false;
    let confirmed = false;

    await page.route('**/auth/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/auth/api/token') {
        return confirmed
          ? route.fulfill({
              json: { accessToken: 'playwright.e30.test', expiresIn: 3600, roles: [] },
            })
          : route.fulfill({ status: 401 });
      }
      if (request.method() === 'GET') {
        return route.fulfill({ body: '<input name="_csrf" value="test-csrf">' });
      }
      const form = new URLSearchParams(request.postData() ?? '');
      expect(form.get('_csrf')).toBe('test-csrf');
      if (path === (register ? '/auth/register' : '/auth/ott/generate')) {
        expect(form.get(register ? 'email' : 'username')).toBe(email);
        if (register) {
          expect(Object.fromEntries(form)).toMatchObject(details);
        }
        requested = true;
        return route.fulfill({ status: 303, headers: { location: '/ott/sent' } });
      }
      expect(path).toBe('/auth/login/ott');
      expect(requested).toBe(true);
      expect(form.get('token')).toBe(code);
      confirmed = true;
      return route.fulfill({ status: 303, headers: { location: '/' } });
    });

    await page.goto(register ? '/registrieren?next=/designer' : '/login?next=/designer');
    if (register) {
      await page.getByLabel('Vorname').fill(details.firstname);
      await page.getByLabel('Nachname').fill(details.surname);
      await page.getByLabel('Geburtsdatum').fill(details.dateOfBirth);
    }
    const submit = page.locator('form button[type="submit"]');
    await page.locator('#email').fill(email);
    if (!headless) await page.waitForTimeout(2_000);
    await submit.click();
    await expect(page).toHaveURL(/\/login\/ott\?/);
    await page.getByLabel('Code aus deiner E-Mail').fill(code);
    if (!headless) await page.waitForTimeout(2_000);
    await submit.click();
    await expect(page).toHaveURL(/\/designer$/);
    await expect(page.getByText('Datei auswählen', { exact: true })).toBeVisible();
    expect(confirmed).toBe(true);
    if (!headless) await page.waitForTimeout(10_000);
  });
}
