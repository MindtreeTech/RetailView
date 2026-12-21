import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { ModuleKey } from '../api/api.models';
import { AuthService } from './auth.service';

/** Signed-in users only; others go to /login with a return URL. */
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  if (auth.isAuthenticated()) return true;
  return inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

/** Module access by role (from /api/v1/me `modules`). The API enforces the same rules. */
export function moduleGuard(module: ModuleKey): CanActivateFn {
  return () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isAuthenticated()) return router.createUrlTree(['/login']);
    return auth.hasModule(module) ? true : router.createUrlTree(['/forbidden'], { queryParams: { module } });
  };
}

/** Keep signed-in users off the login page. */
export const loginPageGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.isAuthenticated() ? inject(Router).parseUrl(auth.homePath()) : true;
};
