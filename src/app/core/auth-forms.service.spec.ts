import { TestBed } from '@angular/core/testing';
import { HttpResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { AuthFormsService } from './auth-forms.service';

describe('AuthFormsService', () => {
  let service: AuthFormsService;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AuthFormsService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  const csrfForm = '<form><input type="hidden" name="_csrf" value="test-csrf"></form>';

  it('sends email as username with a fresh CSRF token and session cookies', async () => {
    const result = firstValueFrom(service.requestLogin(' test@example.com '));
    http.expectOne('/auth/login').flush(csrfForm);
    const post = http.expectOne('/auth/ott/generate');
    expect(post.request.withCredentials).toBe(true);
    expect(post.request.body.get('username')).toBe('test@example.com');
    expect(post.request.body.get('_csrf')).toBe('test-csrf');
    post.event(
      new HttpResponse({
        body: '<h1>Check your inbox</h1>',
        url: 'http://localhost:4200/auth/ott/sent',
      }),
    );
    await expect(result).resolves.toBeUndefined();
  });

  it('submits the registration fields required by the backend', async () => {
    const result = firstValueFrom(
      service.register({
        firstname: ' Ada ',
        surname: ' Example ',
        email: 'ada@example.com',
        dateOfBirth: '1995-04-12',
      }),
    );
    http.expectOne('/auth/register').flush(csrfForm);
    const post = http.expectOne('/auth/register');
    expect(post.request.method).toBe('POST');
    expect(post.request.body.get('firstname')).toBe('Ada');
    expect(post.request.body.get('surname')).toBe('Example');
    expect(post.request.body.get('dateOfBirth')).toBe('1995-04-12');
    post.event(new HttpResponse({ body: '', url: 'http://localhost:4200/auth/ott/sent' }));
    await expect(result).resolves.toBeUndefined();
  });

  it('never posts without a CSRF token', async () => {
    const result = firstValueFrom(service.requestLogin('test@example.com'));
    http.expectOne('/auth/login').flush('<html>Unexpected response</html>');
    await expect(result).rejects.toThrow('nicht vorbereitet');
    http.expectNone('/auth/ott/generate');
  });

  it.each(['throttled', 'quota', 'email'])(
    'does not treat the %s redirect as success',
    async (error) => {
      const result = firstValueFrom(service.requestLogin('test@example.com'));
      http.expectOne('/auth/login').flush(csrfForm);
      http
        .expectOne('/auth/ott/generate')
        .event(
          new HttpResponse({ body: '', url: `http://localhost:4200/auth/login?error=${error}` }),
        );
      await expect(result).rejects.toThrow();
    },
  );

  it('reports an invalid or expired one-time code', async () => {
    const result = firstValueFrom(service.confirm('invalid-code'));
    http.expectOne('/auth/login/ott').flush(csrfForm);
    const post = http.expectOne('/auth/login/ott');
    expect(post.request.body.get('token')).toBe('invalid-code');
    post.event(
      new HttpResponse({ body: '', url: 'http://localhost:4200/auth/login?error=invalid' }),
    );
    await expect(result).rejects.toThrow('ungültig oder abgelaufen');
  });

  it('does not claim that a rejected registration sent an email', async () => {
    const result = firstValueFrom(
      service.register({
        firstname: 'Ada',
        surname: 'Example',
        email: 'ada@example.com',
        dateOfBirth: '2020-01-01',
      }),
    );
    http.expectOne('/auth/register').flush(csrfForm);
    http.expectOne('/auth/register').event(
      new HttpResponse({
        body: '<p class="error">Invalid birth date</p>',
        url: 'http://localhost:4200/auth/register',
      }),
    );
    await expect(result).rejects.toThrow('prüfe deine Angaben');
  });

  it('logs out with a fresh CSRF token and session cookies', async () => {
    const result = firstValueFrom(service.logout());
    http.expectOne('/auth/login').flush(csrfForm);
    const post = http.expectOne('/auth/logout');
    expect(post.request.method).toBe('POST');
    expect(post.request.withCredentials).toBe(true);
    expect(post.request.body.get('_csrf')).toBe('test-csrf');
    post.event(new HttpResponse({ body: '', url: 'http://localhost:4200/auth/login?logout' }));
    await expect(result).resolves.toBeUndefined();
  });
});
