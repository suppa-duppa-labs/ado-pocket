import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { config, rpId } from './config';
import type { Store } from './store';

const COOKIE = 'ado_pocket';
const SESSION_AGE_S = 180 * 24 * 3600;
const CHALLENGE_AGE_MS = 5 * 60_000;
const CONNECT_AGE_MS = 2 * 60_000;
const MAX_FAILURES = 8;
const FAILURE_WINDOW_MS = 15 * 60_000;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const sameText = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

export function setupCode(store: Store): string {
  const existing = store.get<string>('setupCode');
  if (existing) return existing;
  const code = randomBytes(18).toString('base64url');
  store.set('setupCode', code);
  return code;
}

export function createAuth(store: Store) {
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

  const sessionHash = (c: Context) => {
    const token = getCookie(c, COOKIE);
    return token ? sha256(token) : null;
  };
  const signedIn = (c: Context) => {
    const hash = sessionHash(c);
    return hash !== null && store.touchSession(hash, SESSION_AGE_S * 1000);
  };
  const cookieOptions = {
    path: '/',
    httpOnly: true,
    secure: config.origin.startsWith('https:'),
    sameSite: 'Strict',
    maxAge: SESSION_AGE_S,
  } as const;
  const newSession = () => {
    const token = randomBytes(32).toString('base64url');
    store.addSession(sha256(token));
    return token;
  };
  const start = (c: Context) => setCookie(c, COOKIE, newSession(), cookieOptions);

  const requireSession: MiddlewareHandler = async (c, next) => {
    if (!signedIn(c)) return c.json({ error: 'Sign in to continue' }, 401);
    await next();
  };

  return {
    signedIn,
    sessionHash,
    requireSession,
    needsSetup: () => store.credentials().length === 0,

    signOut(c: Context) {
      const hash = sessionHash(c);
      if (hash) store.removeSession(hash);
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
      return sameText(challenge, waiting.challenge) ? newSession() : null;
    },

    mayRegister(c: Context, code: string | undefined): boolean {
      if (signedIn(c)) return true;
      if (locked() || !code) return false;
      const expected = store.get<string>('setupCode');
      if (expected && sameText(expected, code)) return true;
      failures.push(Date.now());
      return false;
    },

    async registrationOptions() {
      const options = await generateRegistrationOptions({
        rpName: 'ADO Pocket',
        rpID: rpId,
        userName: 'ADO Pocket',
        userID: new TextEncoder().encode('owner'),
        attestationType: 'none',
        excludeCredentials: store.credentials().map((c) => ({ id: c.id })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      issue(options.challenge);
      return options;
    },

    async register(c: Context, response: RegistrationResponseJSON): Promise<boolean> {
      const result = await verifyRegistrationResponse({
        response,
        expectedChallenge: redeem,
        expectedOrigin: config.origin,
        expectedRPID: rpId,
        requireUserVerification: true,
      });
      if (!result.verified || !result.registrationInfo) return false;
      const { credential } = result.registrationInfo;
      store.addCredential({
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: response.response.transports ?? [],
      });
      store.remove('setupCode');
      if (!signedIn(c)) start(c);
      return true;
    },

    async signInOptions() {
      const options = await generateAuthenticationOptions({ rpID: rpId, userVerification: 'required' });
      issue(options.challenge);
      return options;
    },

    async signIn(c: Context, response: AuthenticationResponseJSON): Promise<boolean> {
      if (locked()) return false;
      const credential = store.credentials().find((k) => k.id === response.id);
      if (!credential) {
        failures.push(Date.now());
        return false;
      }
      const result = await verifyAuthenticationResponse({
        response,
        expectedChallenge: redeem,
        expectedOrigin: config.origin,
        expectedRPID: rpId,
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
      store.setCounter(credential.id, result.authenticationInfo.newCounter);
      start(c);
      return true;
    },
  };
}

export const sameOriginOnly: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== config.origin) {
    return c.json({ error: 'Request blocked' }, 403);
  }
  await next();
};
