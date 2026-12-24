const RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';

export class SignInNeeded extends Error {}

export const basic = (token: string) => `Basic ${Buffer.from(`:${token}`).toString('base64')}`;
export const cliInstalled = () => Bun.which('az', { PATH: process.env.PATH }) !== null;

async function az(args: string[], options: { timeout?: number; signal?: AbortSignal } = {}): Promise<string> {
  // Without it, programs get the environment this one was started with and not what it has set since.
  const env = process.env;
  const proc = Bun.spawn(['az', ...args], {
    env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    ...options,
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
    { timeout: 45_000 },
  );
  const token = JSON.parse(out) as { accessToken: string; expires_on: number };
  return { value: token.accessToken, expiresAt: Number(token.expires_on) * 1000 };
}

export async function tenants(): Promise<string[]> {
  const out = await az(['account', 'list', '--all', '--query', '[].tenantId', '-o', 'json'], {
    timeout: 45_000,
  });
  return [...new Set(JSON.parse(out) as string[])];
}

export async function currentTenant(): Promise<string | null> {
  const out = await az(['account', 'show', '--query', 'tenantId', '-o', 'tsv']).catch(() => '');
  return out.trim() || null;
}

export async function signInWithBrowser(tenant: string | null, signal?: AbortSignal): Promise<void> {
  await az(['login', '--allow-no-subscriptions', ...inTenant(tenant), '-o', 'none'], {
    timeout: 15 * 60_000,
    signal,
  });
}

export async function signOut(): Promise<void> {
  await az(['account', 'clear'], { timeout: 45_000 }).catch(() => {});
}
