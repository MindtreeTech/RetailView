import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree, provideRouter } from '@angular/router';
import { ModuleKey } from '../api/api.models';
import { authGuard, loginPageGuard, moduleGuard } from './auth.guards';
import { AuthService } from './auth.service';

class FakeAuth {
  readonly modulesSig = signal<ModuleKey[]>([]);
  readonly signedIn = signal(false);
  readonly isAuthenticated = computed(() => this.signedIn());
  hasModule(m: ModuleKey) {
    return this.modulesSig().includes(m);
  }
  homePath() {
    return this.modulesSig().length ? `/${this.modulesSig()[0]}` : '/forbidden';
  }
}

describe('auth guards', () => {
  let auth: FakeAuth;
  const route = {} as ActivatedRouteSnapshot;
  const state = (url: string) => ({ url }) as RouterStateSnapshot;

  beforeEach(() => {
    auth = new FakeAuth();
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: auth }] });
  });

  const run = <T>(fn: () => T) => TestBed.runInInjectionContext(fn);
  const url = (r: unknown) => TestBed.inject(Router).serializeUrl(r as UrlTree);

  it('authGuard sends signed-out users to login with a return URL', () => {
    const result = run(() => authGuard(route, state('/stock?storeId=101')));
    expect(url(result)).toBe('/login?returnUrl=%2Fstock%3FstoreId%3D101');
  });

  it('authGuard lets signed-in users through', () => {
    auth.signedIn.set(true);
    expect(run(() => authGuard(route, state('/sales')))).toBe(true);
  });

  it('moduleGuard allows modules in the user role', () => {
    auth.signedIn.set(true);
    auth.modulesSig.set(['sales', 'stock']);
    expect(run(() => moduleGuard('stock')(route, state('/stock')))).toBe(true);
  });

  it('moduleGuard blocks modules outside the role', () => {
    auth.signedIn.set(true);
    auth.modulesSig.set(['customers']);
    const result = run(() => moduleGuard('admin')(route, state('/admin')));
    expect(url(result)).toBe('/forbidden?module=admin');
  });

  it('loginPageGuard sends signed-in users to their home module', () => {
    auth.signedIn.set(true);
    auth.modulesSig.set(['customers']);
    expect(url(run(() => loginPageGuard(route, state('/login'))))).toBe('/customers');
  });
});
