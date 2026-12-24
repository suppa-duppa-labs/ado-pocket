import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Access } from './access';

/** `origin` is the address this request came in on; `local` marks the app this server is part of. */
export type Env = { Bindings: { origin: string; local?: boolean } };

/** Loaded only where people sign in with passkeys, which the Mac app never does. */
const webauthn = () => import('@simplewebauthn/server');
const COOKIE = 'ado_pocket';
const SESSION_AGE_S = 180 * 24 * 3600;
const CHALLENGE_AGE_MS = 5 * 60_000;
const CONNECT_AGE_MS = 2 * 60_000;
const INVITATION_AGE_MS = 10 * 60_000;
const HOME_SCREEN_AGE_MS = 24 * 3600_000;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const MAX_FAILURES = 8;
const FAILURE_WINDOW_MS = 15 * 60_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const hostOf = (origin: string) => new URL(origin).hostname;
const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

const deviceOf = (agent = '') =>
  (/iPhone|iPad|Android|Windows|Linux/.exec(agent)?.[0] ?? (/Macintosh/.test(agent) ? 'Mac' : '')) ||
  'Browser';
const tidyCode = (code: string) => (code.length > 20 ? code : code.toUpperCase().replace(/[^A-Z0-9]/g, ''));

export function setupCode(access: Access): string {
  const existing = access.get<string>('setupCode');
  if (existing) return existing;
  const code = randomBytes(18).toString('base64url');
  access.set('setupCode', code);
  return code;
}

export function invitation(access: Access): { code: string; expiresAt: number } {
  const code = Array.from({ length: 8 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  const expiresAt = Date.now() + INVITATION_AGE_MS;
  access.invite(sha256(code), expiresAt);
  return { code, expiresAt };
}

export function createAuth(access: Access) {
  const challenges = new Map<string, number>();
  const connecting = new Map<string, { challenge: string; at: number }>();
  let failures: number[] = [];

  const issue = (challenge: string) => {
    const now = Date.now();
    for (const [c, at] of challenges) if (now - at > CHALLENGE_AGE_MS) challenges.delete(c);
    challenges.set(challenge, now);
  };
  const redeem = (challenge: string) => {
    const at = challenges.get(challenge);
    challenges.delete(challenge);
    return at !== undefined && Date.now() - at < CHALLENGE_AGE_MS;
  };
  const locked = () => {
    failures = failures.filter((at) => Date.now() - at < FAILURE_WINDOW_MS);
    return failures.length >= MAX_FAILURES;
  };

  const sessionHash = (c: Context<Env>) => {
    const token = getCookie(c, COOKIE);
    return token ? sha256(token) : null;
  };
  const signedIn = (c: Context<Env>) => {
    if (c.env.local) return true;
    const hash = sessionHash(c);
    return hash !== null && access.touchSession(hash, SESSION_AGE_S * 1000);
  };
  const newSession = (device: string) => {
    const token = randomBytes(32).toString('base64url');
    access.addSession(sha256(token), device);
    return token;
  };
  const start = (c: Context<Env>): string => {
    const token = newSession(deviceOf(c.req.header('user-agent')));
    setCookie(c, COOKIE, token, {
      path: '/',
      httpOnly: true,
      secure: c.env.origin.startsWith('https:'),
      sameSite: 'Strict',
      maxAge: SESSION_AGE_S,
    });
    return sha256(token);
  };

  const requireSession: MiddlewareHandler<Env> = async (c, next) => {
    if (!signedIn(c)) return c.json({ error: 'Sign in to continue' }, 401);
    await next();
  };

  return {
    signedIn,
    sessionHash,
    requireSession,
    needsSetup: () => access.credentials().length === 0,

    signOut(c: Context<Env>) {
      const hash = sessionHash(c);
      if (hash) access.removeSession(hash);
      deleteCookie(c, COOKIE, { path: '/' });
    },

    connect(challenge: string): string {
      const now = Date.now();
      for (const [code, { at }] of connecting) if (now - at > CONNECT_AGE_MS) connecting.delete(code);
      const code = randomBytes(32).toString('base64url');
      connecting.set(code, { challenge, at: now });
      return code;
    },

    redeemConnect(code: string, verifier: string): string | null {
      const waiting = connecting.get(code);
      connecting.delete(code);
      if (!waiting || Date.now() - waiting.at > CONNECT_AGE_MS) return null;
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      return sameText(challenge, waiting.challenge) ? newSession('Mac app') : null;
    },

    /** Lets a device in for a code from the app, and answers another for the icon it puts on its Home Screen. */
    join(c: Context<Env>, given: string): string | null {
      if (locked()) return null;
      const invited = access.takeInvitation(sha256(tidyCode(given)));
      if (!invited) {
        failures.push(Date.now());
        return null;
      }
      for (const before of [invited.by, sessionHash(c)]) if (before) access.removeSession(before);
      const next = randomBytes(32).toString('base64url');
      access.invite(sha256(next), Date.now() + HOME_SCREEN_AGE_MS, start(c));
      return next;
    },

    mayRegister(c: Context<Env>, code: string | undefined): boolean {
      if (signedIn(c)) return true;
      if (locked() || !code) return false;
      const expected = access.get<string>('setupCode');
      if (expected && sameText(expected, code)) return true;
      failures.push(Date.now());
      return false;
    },

    async registrationOptions({ env }: Context<Env>) {
      const options = await (await webauthn()).generateRegistrationOptions({
        rpName: 'ADO Pocket',
        rpID: hostOf(env.origin),
        userName: 'ADO Pocket',
        userID: new TextEncoder().encode('owner'),
        attestationType: 'none',
        excludeCredentials: access.credentials().map((c) => ({ id: c.id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      issue(options.challenge);
      return options;
    },

    async register(c: Context<Env>, response: RegistrationResponseJSON): Promise<boolean> {
      const result = await (await webauthn()).verifyRegistrationResponse({
        response,
        expectedChallenge: redeem,
        expectedOrigin: c.env.origin,
        expectedRPID: hostOf(c.env.origin),
        requireUserVerification: true,
      });
      if (!result.verified || !result.registrationInfo) return false;
      const { credential } = result.registrationInfo;
      access.addCredential({
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: response.response.transports ?? [],
      });
      access.remove('setupCode');
      if (!signedIn(c)) start(c);
      return true;
    },

    async signInOptions({ env }: Context<Env>) {
      const options = await (await webauthn()).generateAuthenticationOptions({
        rpID: hostOf(env.origin),
        userVerification: 'required',
      });
      issue(options.challenge);
      return options;
    },

    async signIn(c: Context<Env>, response: AuthenticationResponseJSON): Promise<boolean> {
      if (locked()) return false;
      const credential = access.credentials().find((k) => k.id === response.id);
      if (!credential) {
        failures.push(Date.now());
        return false;
      }
      const result = await (await webauthn()).verifyAuthenticationResponse({
        response,
        expectedChallenge: redeem,
        expectedOrigin: c.env.origin,
        expectedRPID: hostOf(c.env.origin),
        requireUserVerification: true,
        credential: {
          id: credential.id,
          publicKey: new Uint8Array(credential.publicKey),
          counter: credential.counter,
        },
      });
      if (!result.verified) {
        failures.push(Date.now());
        return false;
      }
      access.setCounter(credential.id, result.authenticationInfo.newCounter);
      start(c);
      return true;
    },
  };
}

export const sameOriginOnly: MiddlewareHandler<Env> = async (c, next) => {
  const reads = c.req.method === 'GET' || c.req.method === 'HEAD';
  if (!reads && (!c.env.origin || c.req.header('origin') !== c.env.origin)) {
    return c.json({ error: 'Request blocked' }, 403);
  }
  await next();
};
