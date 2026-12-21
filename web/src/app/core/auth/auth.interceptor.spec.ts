import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';

describe('authInterceptor', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;
  const auth = { accessToken: vi.fn(async () => 'tok-123'), sessionExpired: vi.fn() };

  beforeEach(() => {
    auth.sessionExpired.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: auth },
      ],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => ctrl.verify());

  it('adds the bearer token to API calls', async () => {
    const p = firstValueFrom(http.get('/api/v1/sales/kpis'));
    await Promise.resolve();
    const req = ctrl.expectOne('/api/v1/sales/kpis');
    expect(req.request.headers.get('Authorization')).toBe('Bearer tok-123');
    req.flush({});
    await p;
  });

  it('does not add a token to public auth endpoints', () => {
    void firstValueFrom(http.get('/api/v1/auth/config'));
    const req = ctrl.expectOne('/api/v1/auth/config');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush({ mode: 'dev' });
  });

  it('ends the session on 401', async () => {
    const p = firstValueFrom(http.get('/api/v1/stock/alerts'));
    await Promise.resolve();
    ctrl.expectOne('/api/v1/stock/alerts').flush({ message: 'expired' }, { status: 401, statusText: 'Unauthorized' });
    await expect(p).rejects.toBeTruthy();
    expect(auth.sessionExpired).toHaveBeenCalled();
  });
});
