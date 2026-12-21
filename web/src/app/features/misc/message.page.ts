import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

/** Forbidden (role cannot open a module) and not-found pages. */
@Component({
  selector: 'rv-message-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, RouterLink],
  template: `
    <section class="rv-card rv-message" aria-labelledby="msg-title">
      <h1 id="msg-title">{{ kind() === 'forbidden' ? 'No access' : 'Page not found' }}</h1>
      <p>
        @if (kind() === 'forbidden') {
          Your role does not include this area of RetailView. Ask an administrator if you need access.
        } @else {
          The page you asked for does not exist.
        }
      </p>
      <a mat-flat-button [routerLink]="auth.isAuthenticated() ? auth.homePath() : '/login'">Go to my home page</a>
    </section>
  `,
  styles: `.rv-message { max-width: 520px; padding: 24px; margin: 40px auto; } h1 { margin-top: 0; font-size: 22px; }`,
})
export class MessagePage {
  protected readonly auth = inject(AuthService);
  readonly kind = input<'forbidden' | 'not-found'>('not-found');
}
