import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthConfig, DevLoginResponse, DevUser, ItemList, Me, ModuleKey } from '../api/api.models';
import { EntraClient } from './entra-client';

const TOKEN_KEY = 'rv.devToken';

/** Module order and labels used by the navigation. */
export const MODULES: { key: ModuleKey; label: string; path: string; icon: string }[] = [
  { key: 'sales', label: 'Sales', path: '/sales', icon: 'payments' },
  { key: 'stores', label: 'Stores', path: '/stores', icon: 'storefront' },
  { key: 'stock', label: 'Stock', path: '/stock', icon: 'inventory_2' },
  { key: 'customers', label: 'Customers', path: '/customers', icon: 'groups' },
  { key: 'suppliers', label: 'Suppliers', path: '/suppliers', icon: 'local_shipping' },
  { key: 'admin', label: 'Admin', path: '/admin', icon: 'admin_panel_settings' },
];

/**
 * Sign-in state. Dev mode: the API issues a JWT for a seeded persona.
 * Entra mode: MSAL handles sign-in and tokens; the API validates them.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  private readonly _config = signal<AuthConfig | null>(null);
  private readonly _me = signal<Me | null>(null);
  private readonly _devToken = signal<string | null>(readToken());
  private entra: EntraClient | null = null;

  readonly config = this._config.asReadonly();
  readonly me = this._me.asReadonly();
  readonly isAuthenticated = computed(() => this._me() !== null);
  readonly mode = computed(() => this._config()?.mode ?? 'dev');
  readonly modules = computed<ModuleKey[]>(() => this._me()?.modules ?? []);
  readonly navItems = computed(() => MODULES.filter((m) => this.modules().includes(m.key)));
  /** Set when configuration or sign-in failed, shown on the login page. */
  readonly initError = signal<string | null>(null);

  /** Runs once at start-up (provideAppInitializer). Never throws: the login page shows errors. */
  async init(): Promise<void> {
    try {
      const config = await firstValueFrom(this.http.get<AuthConfig>('/api/v1/auth/config'));
      this._config.set(config);
      if (config.mode === 'entra') {
        this.entra = await EntraClient.create(config);
        if (this.entra.signedIn) await this.loadMe();
      } else if (this._devToken()) {
        await this.loadMe();
      }
    } catch (err) {
      this.initError.set(describe(err));
      this._me.set(null);
    }
  }

  /** Bearer token for API calls (null when signed out). */
  async accessToken(): Promise<string | null> {
    if (this.mode() === 'entra') return this.entra ? this.entra.accessToken() : null;
    return this._devToken();
  }

  devUsers(): Promise<ItemList<DevUser>> {
    return firstValueFrom(this.http.get<ItemList<DevUser>>('/api/v1/auth/dev-users'));
  }

  async devLogin(userId: string): Promise<void> {
    const res = await firstValueFrom(this.http.post<DevLoginResponse>('/api/v1/auth/dev-login', { userId }));
    this.setDevToken(res.accessToken);
    // /me is the source of truth for modules and scope.
    await this.loadMe();
  }

  async entraLogin(): Promise<void> {
    if (!this.entra) throw new Error('Entra sign-in is not configured.');
    await this.entra.login();
  }

  async logout(): Promise<void> {
    this._me.set(null);
    this.setDevToken(null);
    if (this.mode() === 'entra' && this.entra) {
      await this.entra.logout();
      return;
    }
    await this.router.navigate(['/login']);
  }

  /** Clear local session after the API rejected the token (401). */
  sessionExpired(): void {
    this._me.set(null);
    this.setDevToken(null);
    void this.router.navigate(['/login'], { queryParams: { expired: 1 } });
  }

  hasModule(module: ModuleKey): boolean {
    return this.modules().includes(module);
  }

  /** First module the user can open (used after sign-in and for '/'). */
  homePath(): string {
    return this.navItems()[0]?.path ?? '/forbidden';
  }

  private async loadMe(): Promise<void> {
    try {
      this._me.set(await firstValueFrom(this.http.get<Me>('/api/v1/me')));
    } catch (err) {
      this._me.set(null);
      this.setDevToken(null);
      throw err;
    }
  }

  private setDevToken(token: string | null): void {
    this._devToken.set(token);
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* storage unavailable (private mode): keep token in memory only */
    }
  }
}

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function describe(err: unknown): string {
  if (err && typeof err === 'object' && 'status' in err) {
    const status = (err as { status: number }).status;
    if (status === 0) return 'Cannot reach the RetailView API. Check that the api service is running.';
    if (status === 401) return 'Your session has expired. Please sign in again.';
    return `Sign-in failed (HTTP ${status}).`;
  }
  return err instanceof Error ? err.message : 'Sign-in failed.';
}
