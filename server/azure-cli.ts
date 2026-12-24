const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';
const ANSWERS_WITHIN_MS = 45_000;
const SIGN_IN_WITHIN_MS = 15 * 60_000;

export class SignInNeeded extends Error {}

export const basic = (token: string) => `Basic ${Buffer.from(`:${token}`).toString('base64')}`;
export const cliInstalled = () => Bun.which('az', { PATH: process.env.PATH }) !== null;

const running = new Set<() => Promise<number>>();

/** Gives up whatever the Azure CLI is doing, such as waiting for a sign-in in the browser. */
export async function stopAzureCli(): Promise<void> {
  await Promise.all([...running].map((stop) => stop()));
}

async function az(args: string[], within: number, given?: AbortSignal): Promise<string> {
  given?.throwIfAborted();
  const signal = AbortSignal.any([AbortSignal.timeout(within), ...(given ? [given] : [])]);
  // Without it, programs get the environment this one was started with and not what it has set since.
  const env = process.env;
  const proc = Bun.spawn(['az', ...args], {
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    detached: true,
  });
  // `az` can be a script that starts the real program, which only a signal to the whole group reaches.
  const stop = () => {
    if (proc.exitCode === null && proc.signalCode === null) process.kill(-proc.pid);
    return proc.exited;
  };
  signal.addEventListener('abort', stop);
  running.add(stop);
  proc.exited.finally(() => {
    signal.removeEventListener('abort', stop);
    running.delete(stop);
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code === 0) return out;
  if (/az login|AADSTS|refresh token/i.test(err)) throw new SignInNeeded('Sign in with Microsoft again');
  throw new Error('The Azure CLI did not answer');
}

const inTenant = (tenant: string | null) => (tenant ? ['--tenant', tenant] : []);

export async function accessToken(tenant: string | null): Promise<{ value: string; expiresAt: number }> {
  const out = await az(
    ['account', 'get-access-token', '--resource', RESOURCE, ...inTenant(tenant), '-o', 'json'],
    ANSWERS_WITHIN_MS,
  );
  const token = JSON.parse(out) as { accessToken: string; expires_on: number };
  return { value: token.accessToken, expiresAt: Number(token.expires_on) * 1000 };
}

export async function tenants(): Promise<string[]> {
  const out = await az(
    ['account', 'list', '--all', '--query', '[].tenantId', '-o', 'json'],
    ANSWERS_WITHIN_MS,
  );
  return [...new Set(JSON.parse(out) as string[])];
}

export async function currentTenant(): Promise<string | null> {
  const out = await az(['account', 'show', '--query', 'tenantId', '-o', 'tsv'], ANSWERS_WITHIN_MS).catch(
    () => '',
  );
  return out.trim() || null;
}

export async function signInWithBrowser(tenant: string | null, signal?: AbortSignal): Promise<void> {
  await az(
    ['login', '--allow-no-subscriptions', ...inTenant(tenant), '-o', 'none'],
    SIGN_IN_WITHIN_MS,
    signal,
  );
}

export async function signOut(): Promise<void> {
  await az(['account', 'clear'], ANSWERS_WITHIN_MS).catch(() => {});
}
