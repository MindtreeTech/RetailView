import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { DevUser } from '../../core/api/api.models';
import { errorMessage } from '../../core/api/api.service';
import { AuthService } from '../../core/auth/auth.service';
import { humanise } from '../../core/format/format';
import { Icon } from '../../shared/icon';
import { StateView } from '../../shared/state-view';

/** Sign-in. Dev mode lists seeded personas; Entra mode redirects to Microsoft sign-in. */
@Component({
  selector: 'rv-login-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatProgressSpinnerModule, StateView, Icon],
  template: `
    <main class="rv-login">
      <section class="rv-login__card rv-card" aria-labelledby="login-title">
        <div class="rv-login__brand">RetailView</div>
        <h1 id="login-title">Sign in</h1>
        <p class="rv-muted">Customer, sales and inventory analytics.</p>

        @if (expired()) {
          <div class="rv-banner rv-banner--warn" role="status">
            <rv-icon name="warning" [size]="18" /> Your session has ended. Please sign in again.
          </div>
        }
        @if (auth.initError(); as err) {
          <div class="rv-banner rv-banner--bad" role="alert"><rv-icon name="warning" [size]="18" /> {{ err }}</div>
        }
        @if (error(); as err) {
          <div class="rv-banner rv-banner--bad" role="alert"><rv-icon name="warning" [size]="18" /> {{ err }}</div>
        }

        @if (auth.mode() === 'entra') {
          <button mat-flat-button type="button" class="rv-login__entra" (click)="entra()" [disabled]="busy()">
            Sign in with Microsoft
          </button>
        } @else {
          <p class="rv-login__hint">Local development: choose a demo persona. Each persona has a different role and store or region scope.</p>
          @if (loading()) {
            <rv-state kind="loading" message="Loading personas…" />
          } @else if (users().length === 0 && !error()) {
            <rv-state kind="empty" message="No personas found. Is the database seeded?" />
          } @else {
            <ul class="rv-login__users" role="list">
              @for (u of users(); track u.userId) {
                <li>
                  <button type="button" class="rv-persona" (click)="devLogin(u)" [disabled]="busy()">
                    <span class="rv-persona__name">{{ u.displayName }}</span>
                    <span class="rv-persona__meta">{{ roleLabel(u.role) }} · {{ u.scopeLabel }}</span>
                    @if (busyUser() === u.userId) {
                      <mat-spinner diameter="18" />
                    }
                  </button>
                </li>
              }
            </ul>
          }
        }
        <p class="rv-login__note">All data in this environment is synthetic.</p>
      </section>
    </main>
  `,
  styleUrl: './login.page.scss',
})
export class LoginPage {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  readonly returnUrl = input<string | undefined>();
  readonly expired = input<string | undefined>();

  protected readonly users = signal<DevUser[]>([]);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly busyUser = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  constructor() {
    if (this.auth.mode() === 'dev' && !this.auth.initError()) void this.loadUsers();
  }

  protected roleLabel(role: string): string {
    return humanise(role);
  }

  protected async devLogin(u: DevUser): Promise<void> {
    this.busy.set(true);
    this.busyUser.set(u.userId);
    this.error.set(null);
    try {
      await this.auth.devLogin(u.userId);
      await this.router.navigateByUrl(this.safeReturnUrl() ?? this.auth.homePath());
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
      this.busyUser.set(null);
    }
  }

  protected async entra(): Promise<void> {
    this.busy.set(true);
    try {
      await this.auth.entraLogin();
    } catch (err) {
      this.error.set(errorMessage(err));
      this.busy.set(false);
    }
  }

  private async loadUsers(): Promise<void> {
    this.loading.set(true);
    try {
      this.users.set((await this.auth.devUsers()).items);
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.loading.set(false);
    }
  }

  /** Only same-app paths are allowed as return URLs. */
  private safeReturnUrl(): string | null {
    const url = this.returnUrl();
    return url && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/login') && !url.startsWith('/forbidden') ? url : null;
  }
}
