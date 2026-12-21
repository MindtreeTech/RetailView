import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, from, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';

/** Endpoints that must work before sign-in. */
const PUBLIC = ['/api/v1/auth/config', '/api/v1/auth/dev-users', '/api/v1/auth/dev-login', '/api/health'];

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/') || PUBLIC.some((p) => req.url.startsWith(p))) {
    return next(req);
  }
  const auth = inject(AuthService);
  return from(auth.accessToken()).pipe(
    switchMap((token) => next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req)),
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 401 && !req.url.endsWith('/api/v1/me')) {
        auth.sessionExpired();
      }
      return throwError(() => err);
    }),
  );
};
