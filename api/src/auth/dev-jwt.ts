import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Minimal HS256 JWT for AUTH_MODE=dev only (local personas). Production uses Entra ID tokens
 * validated against the tenant JWKS (see entra-verifier.ts).
 */
export interface DevClaims {
  sub: string;
  name: string;
  iss: string;
  aud: string;
  iat: number;
  exp: number;
}

export const DEV_ISSUER = 'retailview-local-dev';
export const DEV_AUDIENCE = 'retailview-api';

const b64url = (input: Buffer | string): string => Buffer.from(input).toString('base64url');

export function signDevToken(claims: Pick<DevClaims, 'sub' | 'name'>, secret: string, ttlSeconds: number, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const payload: DevClaims = { ...claims, iss: DEV_ISSUER, aud: DEV_AUDIENCE, iat, exp: iat + ttlSeconds };
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${signature}`;
}

export function verifyDevToken(token: string, secret: string, now = Date.now()): DevClaims {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const [header, body, signature] = parts;
  const parsedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { alg?: string };
  if (parsedHeader.alg !== 'HS256') throw new Error('Unsupported token algorithm');
  const expected = createHmac('sha256', secret).update(`${header}.${body}`).digest();
  const actual = Buffer.from(signature, 'base64url');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new Error('Invalid token signature');
  const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as DevClaims;
  if (claims.iss !== DEV_ISSUER || claims.aud !== DEV_AUDIENCE) throw new Error('Invalid token issuer or audience');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now) throw new Error('Token expired');
  if (!claims.sub) throw new Error('Token has no subject');
  return claims;
}
