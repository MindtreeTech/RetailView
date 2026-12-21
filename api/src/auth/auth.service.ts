import { ForbiddenException, Inject, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../config/app-config';
import { logger } from '../common/json-logger';
import { modulesForRole, scopeLabel } from './access';
import { MeResponse, UserContext } from './auth.types';
import { signDevToken, verifyDevToken } from './dev-jwt';
import { EntraVerifier } from './entra-verifier';
import { UserDirectoryService } from './user-directory.service';

@Injectable()
export class AuthService {
  private readonly entra: EntraVerifier | null;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly users: UserDirectoryService,
  ) {
    this.entra = config.auth.mode === 'entra' ? new EntraVerifier(config) : null;
  }

  get mode(): 'dev' | 'entra' {
    return this.config.auth.mode;
  }

  authConfig(): Record<string, string> {
    if (this.config.auth.mode === 'dev') return { mode: 'dev' };
    return {
      mode: 'entra',
      tenantId: this.config.auth.entraTenantId,
      clientId: this.config.auth.entraClientId,
      apiScope: `${this.config.auth.entraAudience}/access_as_user`,
    };
  }

  private requireDevMode(): void {
    if (this.config.auth.mode !== 'dev') throw new NotFoundException();
  }

  async devUsers(): Promise<{ items: { userId: string; displayName: string; role: string; scopeLabel: string }[] }> {
    this.requireDevMode();
    const users = await this.users.listUsers();
    return {
      items: users.map((u) => ({ userId: u.userId, displayName: u.displayName, role: u.role, scopeLabel: scopeLabel(u.scopes) })),
    };
  }

  async devLogin(userId: string): Promise<{ accessToken: string; expiresIn: number; user: MeResponse }> {
    this.requireDevMode();
    const user = await this.users.findUser(userId);
    if (!user) throw new UnauthorizedException('Unknown user');
    const ttl = this.config.auth.devTokenTtlSeconds;
    const accessToken = signDevToken({ sub: user.userId, name: user.displayName }, this.config.auth.devSecret, ttl);
    logger.log({ msg: 'dev login', userId: user.userId }, 'Auth');
    return { accessToken, expiresIn: ttl, user: this.me(user) };
  }

  me(user: UserContext): MeResponse {
    return { ...user, modules: modulesForRole(user.role) };
  }

  /** Verifies a bearer token and resolves the caller from ops.user_scope. */
  async authenticate(token: string): Promise<UserContext> {
    let userId: string;
    try {
      userId =
        this.config.auth.mode === 'dev'
          ? verifyDevToken(token, this.config.auth.devSecret).sub
          : await this.entra!.verify(token);
    } catch (err) {
      throw new UnauthorizedException(`Invalid access token: ${(err as Error).message}`);
    }
    const user = await this.users.findUser(userId);
    if (!user) throw new ForbiddenException('User has no RetailView access (not in any RetailView group)');
    if (!user.scopes.length) throw new ForbiddenException('User has no store or region scope');
    return user;
  }
}
