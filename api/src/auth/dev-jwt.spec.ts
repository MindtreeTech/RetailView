import { signDevToken, verifyDevToken } from './dev-jwt';

describe('dev JWT (AUTH_MODE=dev)', () => {
  const secret = 'test-secret';

  it('round-trips a token', () => {
    const token = signDevToken({ sub: 'exec@retailview.local', name: 'Erin' }, secret, 60);
    expect(verifyDevToken(token, secret).sub).toBe('exec@retailview.local');
  });

  it('rejects a wrong secret, tampering and expiry', () => {
    const token = signDevToken({ sub: 'exec@retailview.local', name: 'Erin' }, secret, 60);
    expect(() => verifyDevToken(token, 'other')).toThrow('signature');
    const [h, , s] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'admin@retailview.local' })).toString('base64url');
    expect(() => verifyDevToken(`${h}.${forged}.${s}`, secret)).toThrow('signature');
    const old = signDevToken({ sub: 'x@retailview.local', name: 'X' }, secret, 60, Date.now() - 120_000);
    expect(() => verifyDevToken(old, secret)).toThrow('expired');
  });

  it('rejects alg=none tokens', () => {
    const h = Buffer.from(JSON.stringify({ alg: 'none' })).toString('base64url');
    const b = Buffer.from(JSON.stringify({ sub: 'admin@retailview.local' })).toString('base64url');
    expect(() => verifyDevToken(`${h}.${b}.`, secret)).toThrow('algorithm');
  });
});
