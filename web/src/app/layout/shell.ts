import { BreakpointObserver } from '@angular/cdk/layout';
import { httpResource } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { Freshness } from '../core/api/api.models';
import { API } from '../core/api/api.service';
import { AuthService } from '../core/auth/auth.service';
import { duration, humanise } from '../core/format/format';
import { autoRefresh } from '../core/refresh/auto-refresh';
import { Icon } from '../shared/icon';

/** Signed-in layout: sidebar navigation, header with the user, data-delay banner and the page. */
@Component({
  selector: 'rv-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MatSidenavModule, MatButtonModule, MatTooltipModule, Icon],
  template: `
    <a class="rv-skip-link" href="#main">Skip to content</a>
    <mat-sidenav-container class="rv-shell">
      <mat-sidenav
        class="rv-sidebar"
        [mode]="compact() ? 'over' : 'side'"
        [opened]="!compact() || menuOpen()"
        (closed)="menuOpen.set(false)"
        [fixedInViewport]="compact()"
      >
        <div class="rv-brand">RetailView</div>
        <nav aria-label="Main">
          @for (item of auth.navItems(); track item.key) {
            <a
              class="rv-nav-link"
              [routerLink]="item.path"
              routerLinkActive="rv-nav-link--active"
              ariaCurrentWhenActive="page"
              (click)="menuOpen.set(false)"
              >{{ item.label }}</a
            >
          }
        </nav>
      </mat-sidenav>

      <mat-sidenav-content class="rv-content">
        <header class="rv-header">
          @if (compact()) {
            <button mat-icon-button type="button" (click)="menuOpen.set(true)" aria-label="Open navigation">
              <rv-icon name="menu" />
            </button>
          }
          <span class="rv-header__spacer"></span>
          @if (auth.me(); as me) {
            <span class="rv-header__user">
              <span class="rv-header__name">{{ me.displayName }}</span>
              <span class="rv-header__role">· {{ role() }}</span>
            </span>
          }
          <button mat-icon-button type="button" (click)="auth.logout()" matTooltip="Sign out" aria-label="Sign out">
            <rv-icon name="logout" />
          </button>
        </header>

        @if (delayNotice(); as notice) {
          <div class="rv-banner rv-banner--warn" role="status">
            <rv-icon name="warning" [size]="18" />
            <span>{{ notice }}</span>
          </div>
        }

        <main id="main" class="rv-main" tabindex="-1">
          <router-outlet />
        </main>
      </mat-sidenav-content>
    </mat-sidenav-container>
  `,
  styleUrl: './shell.scss',
})
export class Shell {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** Tablets and phones: navigation becomes an overlay. */
  protected readonly compact = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 959.98px)')
      .pipe(map((r) => r.matches)),
    { initialValue: false },
  );
  protected readonly menuOpen = signal(false);

  protected readonly role = computed(() => humanise(this.auth.me()?.role));

  private readonly freshness = httpResource<Freshness>(() => `${API}/freshness`);

  /** Warn when any feed the user relies on is late (DQ freshness rule). */
  protected readonly delayNotice = computed(() => {
    const f = this.freshness.hasValue() ? this.freshness.value() : null;
    if (!f) return null;
    const sources = f.sources.filter((s) => s.isDelayed);
    const locations = f.delayedLocations ?? [];
    if (!sources.length && !locations.length) return null;
    const parts: string[] = [];
    if (sources.length) {
      parts.push(sources.map((s) => `${humanise(s.source)} (${duration(s.delayMinutes)} late)`).join(', '));
    }
    if (locations.length) {
      const names = locations.slice(0, 3).map((l) => l.locationName).join(', ');
      const more = locations.length > 3 ? ` and ${locations.length - 3} more` : '';
      parts.push(`data from ${names}${more} is delayed`);
    }
    return `Some figures may be out of date: ${parts.join('; ')}.`;
  });

  constructor() {
    autoRefresh(() => [this.freshness]);
    // Move focus to the page after navigation so keyboard and screen-reader users land on new content.
    this.router.events.pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed()).subscribe(() => {
      queueMicrotask(() => document.getElementById('main')?.focus({ preventScroll: true }));
    });
  }
}
