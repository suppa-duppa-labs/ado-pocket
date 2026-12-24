import { existsSync } from 'node:fs';

const APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
type Status = { BackendState: string; CertDomains?: string[] | null };
type Serving = {
  TCP?: Record<string, unknown>;
  Web?: Record<string, { Handlers: Record<string, { Proxy?: string }> }>;
};

const program = () => Bun.which('tailscale', { PATH: process.env.PATH }) ?? (existsSync(APP) ? APP : null);

async function run(args: string[]): Promise<string> {
  const command = program();
  if (!command) throw new Error('Tailscale is not installed');
  const proc = Bun.spawn([command, ...args], {
    env: process.env,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: 15_000,
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(err.trim().split('\n').at(-1) || 'Tailscale did not answer');
  return out;
}

/** The name this computer has on its tailnet, or why it has none. */
export async function tailnetName(): Promise<{ name: string } | { missing: 'app' | 'connection' | 'https' }> {
  if (!program()) return { missing: 'app' };
  const status = await run(['status', '--json', '--peers=false']).then(
    (text) => JSON.parse(text) as Status,
    () => null,
  );
  if (status?.BackendState !== 'Running') return { missing: 'connection' };
  const name = status.CertDomains?.[0];
  return name ? { name } : { missing: 'https' };
}

export async function publish(name: string, wanted: number, target: string): Promise<number> {
  const serving = JSON.parse((await run(['serve', 'status', '--json'])) || '{}') as Serving;
  const proxied = (port: number) => serving.Web?.[`${name}:${port}`]?.Handlers['/']?.Proxy;
  let port = wanted;
  while (serving.TCP?.[port] && proxied(port) !== target) port++;
  await run(['serve', '--bg', `--https=${port}`, target]);
  return port;
}

export async function unpublish(port: number): Promise<void> {
  await run(['serve', `--https=${port}`, 'off']).catch(() => {});
}
