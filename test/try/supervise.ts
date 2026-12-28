import { join } from 'node:path';
import { START_AGAIN, settings } from './settings';

/** Holds the control port, so that a browser that asks while everything starts over waits for its answer. */
export async function supervise() {
  let ready = Promise.withResolvers<number>();
  let child: Bun.Subprocess | null = null;
  let ending = false;

  async function forward(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const body = request.method === 'POST' ? await request.arrayBuffer() : undefined;
    const answer = await fetch(`http://127.0.0.1:${await ready.promise}${pathname}`, {
      method: request.method,
      headers: request.headers,
      body,
      redirect: 'manual',
    });
    if (pathname === '/reset' && answer.status === 303) ready = Promise.withResolvers();
    return new Response(await answer.arrayBuffer(), answer);
  }
  try {
    Bun.serve({ hostname: '127.0.0.1', port: settings.controlPort, idleTimeout: 60, fetch: forward });
  } catch (e) {
    console.error(`Could not listen on TRY_CONTROL_PORT: ${(e as Error).message}`);
    process.exit(1);
  }

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      ending = true;
      child?.kill('SIGTERM');
    });
  }

  let printed = false;
  let code = START_AGAIN;
  while (code === START_AGAIN && !ending) {
    child = Bun.spawn([process.execPath, join(import.meta.dir, 'main.ts'), 'serve'], {
      stdin: 'ignore',
      stdout: 'inherit',
      stderr: 'inherit',
      ipc(port: number) {
        ready.resolve(port);
        if (printed) return;
        printed = true;
        console.log(`App: ${settings.appUrl}\nControl: ${settings.controlUrl}`);
      },
    });
    code = await child.exited;
  }
  process.exit(ending && code === START_AGAIN ? 0 : code);
}
