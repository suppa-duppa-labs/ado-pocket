import { accessToken, basic, SignInNeeded } from '../azure-cli';
import { config } from '../config';

export class AdoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export class AzureSignInExpired extends AdoError {
  constructor() {
    super('Your Azure sign-in has expired', 503);
  }
}

let cached: { value: string; expiresAt: number } | null = null;
let pending: Promise<string> | null = null;
let expired = false;
const listeners = new Set<() => void>();

export const azureState = () => (expired ? 'expired' : 'ok');
export const onAzureState = (fn: () => void) => listeners.add(fn);

function setExpired(value: boolean) {
  if (expired === value) return;
  expired = value;
  for (const fn of listeners) fn();
}

async function requestToken(): Promise<string> {
  try {
    cached = await accessToken(config.tenant);
  } catch (e) {
    if (e instanceof SignInNeeded) {
      setExpired(true);
      throw new AzureSignInExpired();
    }
    throw new AdoError((e as Error).message, 503);
  }
  setExpired(false);
  return cached.value;
}

async function bearer(force: boolean): Promise<string> {
  if (!force && cached && cached.expiresAt - Date.now() > 5 * 60_000) return cached.value;
  pending ??= requestToken().finally(() => {
    pending = null;
  });
  return pending;
}

export async function adoAuthorization(force = false): Promise<string> {
  if (config.adoPat) return basic(config.adoPat);
  return `Bearer ${config.adoToken ?? (await bearer(force))}`;
}

export function forgetToken() {
  cached = null;
}

type Options = {
  method?: string;
  body?: unknown;
  raw?: BodyInit;
  contentType?: string;
  accept?: string;
  query?: Record<string, string | number | boolean | undefined>;
  version?: string;
};

function buildUrl(path: string, { query, version = '7.1' }: Options): string {
  const url = new URL(path.startsWith('http') ? path : `${config.adoBase}/${path}`);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
  if (!url.searchParams.has('api-version')) url.searchParams.set('api-version', version);
  return url.toString();
}

function readableMessage(text: string, status: number): string {
  try {
    const { message } = JSON.parse(text) as { message?: string };
    if (message) return message.replace(/^(TF|VS)\d+:\s*/, '');
  } catch {
    return `Azure DevOps returned an error (${status})`;
  }
  return `Azure DevOps returned an error (${status})`;
}

export async function adoFetch(path: string, options: Options = {}): Promise<Response> {
  const url = buildUrl(path, options);
  const send = async (authorization: string) =>
    fetch(url, {
      method: options.method ?? 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(60_000),
      headers: {
        Authorization: authorization,
        Accept: options.accept ?? 'application/json',
        'X-TFS-FedAuthRedirect': 'Suppress',
        ...(options.body !== undefined || options.raw !== undefined
          ? { 'Content-Type': options.contentType ?? 'application/json' }
          : {}),
      },
      body: options.raw ?? (options.body === undefined ? undefined : JSON.stringify(options.body)),
    });

  const signedOut = (r: Response) => r.status === 401 || r.status === 203 || r.status === 302;
  let res = await send(await adoAuthorization());
  if (signedOut(res)) res = await send(await adoAuthorization(true));
  if (signedOut(res)) {
    setExpired(true);
    throw new AzureSignInExpired();
  }
  setExpired(false);
  if (!res.ok) throw new AdoError(readableMessage(await res.text(), res.status), res.status);
  return res;
}

export async function ado<T>(path: string, options: Options = {}): Promise<T> {
  const res = await adoFetch(path, options);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}
