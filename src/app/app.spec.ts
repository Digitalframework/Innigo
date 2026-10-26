import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of, throwError } from 'rxjs';
import { App } from './app';
import { routes } from './app.routes';
import { AuthService, NotAuthenticatedError } from './core/auth.service';
import { AuthFormsService } from './core/auth-forms.service';
import { minimumAge } from './pages/auth/auth-page';
import { FormControl } from '@angular/forms';

const likelySignedIn = signal(false);
const auth = {
  loginUrl: '/login',
  getToken: vi.fn(),
  clear: vi.fn(),
  likelySignedIn,
  email: signal<string | null>(null),
  displayName: signal<string | null>(null),
};
const forms = { requestLogin: vi.fn(), register: vi.fn(), confirm: vi.fn() };

function fill(page: HTMLElement, name: string, value: string) {
  const field = page.querySelector<HTMLInputElement>(`#${name}`)!;
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

describe('Innigo public pages and authentication', () => {
  beforeEach(async () => {
    sessionStorage.clear();
    vi.resetAllMocks();
    auth.getToken.mockReturnValue(throwError(() => new NotAuthenticatedError(auth.loginUrl)));
    forms.requestLogin.mockReturnValue(of(undefined));
    forms.register.mockReturnValue(of(undefined));
    forms.confirm.mockReturnValue(of(undefined));
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter(routes),
        { provide: AuthService, useValue: auth },
        { provide: AuthFormsService, useValue: forms },
      ],
    }).compileComponents();
  });

  it('creates the app', () => expect(TestBed.createComponent(App).componentInstance).toBeTruthy());

  it('opens the landing page without requesting authentication', async () => {
    const harness = await RouterTestingHarness.create('/');
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Dein Raum.');
    expect(harness.routeNativeElement?.querySelector('app-top-nav')).toBeNull();
    expect(auth.getToken).not.toHaveBeenCalled();
  });

  it.each(['/designer', '/profil', '/guthaben'])(
    'protects %s and preserves the destination',
    async (path) => {
      const harness = await RouterTestingHarness.create(path);
      const router = TestBed.inject(Router);
      expect(router.url.startsWith('/login?')).toBe(true);
      expect(router.parseUrl(router.url).queryParams['next']).toBe(path);
      expect(harness.routeNativeElement?.querySelector('#auth-title')?.textContent).toContain(
        'Willkommen',
      );
    },
  );

  it('links to the Angular forms and moves the before/after comparison', async () => {
    const harness = await RouterTestingHarness.create('/');
    const page = harness.routeNativeElement!;
    expect(page.querySelector('.hero-actions a')?.getAttribute('href')).toBe('/registrieren');
    expect(page.querySelector('.login-link')?.getAttribute('href')).toBe('/login');
    expect(page.querySelector('.login-link')?.getAttribute('target')).toBeNull();
    const range = page.querySelector<HTMLInputElement>('.compare-range')!;
    range.value = '20';
    range.dispatchEvent(new Event('input'));
    harness.detectChanges();
    expect(page.querySelector<HTMLElement>('.compare')?.style.getPropertyValue('--pos')).toBe('20%');
  });

  it('shows "Zum Designer" instead of "Anmelden" after a sign-in', async () => {
    likelySignedIn.set(true);
    const harness = await RouterTestingHarness.create('/');
    const link = harness.routeNativeElement!.querySelector('.login-link');
    expect(link?.textContent).toContain('Zum Designer');
    expect(link?.getAttribute('href')).toBe('/designer');
    likelySignedIn.set(false);
  });

  it('rejects invalid email before requesting a link', async () => {
    const harness = await RouterTestingHarness.create('/login');
    fill(harness.routeNativeElement!, 'email', 'invalid');
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    harness.detectChanges();
    expect(forms.requestLogin).not.toHaveBeenCalled();
    expect(harness.routeNativeElement!.querySelector('#email-error')?.textContent).toContain(
      'gültige',
    );
  });

  it('requests an email link and navigates to the confirmation page', async () => {
    const harness = await RouterTestingHarness.create('/login?next=%2Fprofil');
    fill(harness.routeNativeElement!, 'email', 'ada@example.com');
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(forms.requestLogin).toHaveBeenCalledWith('ada@example.com');
    expect(navigate).toHaveBeenCalledWith(['/login/ott'], { queryParams: { next: '/profil' } });
  });

  it('validates registration and submits all required fields', async () => {
    const harness = await RouterTestingHarness.create('/registrieren');
    const page = harness.routeNativeElement!;
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(forms.register).not.toHaveBeenCalled();
    fill(page, 'firstname', 'Ada');
    fill(page, 'surname', 'Example');
    fill(page, 'email', 'ada@example.com');
    fill(page, 'dateOfBirth', '1995-04-12');
    page.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(forms.register).toHaveBeenCalledWith(
      expect.objectContaining({
        firstname: 'Ada',
        surname: 'Example',
        email: 'ada@example.com',
        dateOfBirth: '1995-04-12',
      }),
    );
    expect(navigate).toHaveBeenCalled();
  });

  it('does not redeem emailed codes until the user explicitly confirms', async () => {
    const harness = await RouterTestingHarness.create('/login/ott?token=test-code&next=%2Fprofil');
    expect(forms.confirm).not.toHaveBeenCalled();
    expect(harness.routeNativeElement!.querySelector<HTMLInputElement>('#token')?.value).toBe(
      'test-code',
    );
    auth.getToken.mockReturnValue(of('valid-token'));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(forms.confirm).toHaveBeenCalledWith('test-code');
    expect(auth.clear).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith('/profil');
  });

  it('does not accept an external return URL', async () => {
    const harness = await RouterTestingHarness.create('/login/ott?next=https%3A%2F%2Fexample.com');
    fill(harness.routeNativeElement!, 'token', 'test-code');
    auth.getToken.mockReturnValue(of('valid-token'));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    expect(navigate).toHaveBeenCalledWith('/designer');
  });

  it('shows a retryable service error without losing the email address', async () => {
    const harness = await RouterTestingHarness.create('/login');
    forms.requestLogin.mockReturnValue(throwError(() => new Error('offline')));
    const page = harness.routeNativeElement!;
    fill(page, 'email', 'ada@example.com');
    page.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    harness.detectChanges();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain('nicht erreichbar');
    expect(page.querySelector<HTMLInputElement>('#email')?.value).toBe('ada@example.com');
    expect(page.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });

  it('validates minimum age and real calendar dates', () => {
    expect(minimumAge(new FormControl('2020-01-01'))).toEqual({ age: true });
    expect(minimumAge(new FormControl('1990-02-31'))).toEqual({ date: true });
    expect(minimumAge(new FormControl('1990-02-28'))).toBeNull();
  });

  it('returns unknown addresses to the public home page', async () => {
    await RouterTestingHarness.create('/unknown-page');
    expect(TestBed.inject(Router).url).toBe('/');
  });
});
