import type { AppConfig } from '../config/app-config';

/**
 * Validates Microsoft Entra ID access tokens (AUTH_MODE=entra) against the tenant's JWKS.
 * `jose` is ESM-only, so it is loaded lazily; Node 22.12+ can require() ES modules.
 */
export class EntraVerifier {
  private jwks: unknown = null;
  private jose: typeof import('jose') | null = null;

  constructor(private readonly config: AppConfig) {}

  private async load(): Promise<void> {
    if (this.jose) return;
    this.jose = await import('jose');
    const tenant = this.config.auth.entraTenantId;
    this.jwks = this.jose.createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`), {
      cacheMaxAge: 6 * 3600 * 1000,
      cooldownDuration: 30000,
    });
  }

  /** Returns the caller's UPN (lower case) after verifying signature, issuer, audience and expiry. */
  async verify(token: string): Promise<string> {
    await this.load();
    const tenant = this.config.auth.entraTenantId;
    const { payload } = await this.jose!.jwtVerify(token, this.jwks as Parameters<typeof import('jose').jwtVerify>[1], {
      issuer: [`https://login.microsoftonline.com/${tenant}/v2.0`, `https://sts.windows.net/${tenant}/`],
      audience: this.config.auth.entraAudience,
      clockTolerance: 60,
    });
    const upn = (payload.preferred_username ?? payload.upn ?? payload.email) as string | undefined;
    if (!upn) throw new Error('Token has no user principal name');
    return upn.toLowerCase();
  }
}
