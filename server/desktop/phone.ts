import { hostname, networkInterfaces } from 'node:os';
import type { PhoneAccess, PhoneWay } from '../../shared/types';
import type { Access } from '../access';
import { invitation } from '../auth';
import { publish, tailnetName, unpublish } from './tailscale';

type Handler = (request: Request, origin: string) => Response | Promise<Response>;
type Ports = { local: number; tailnet: number };
type Open = { way: PhoneWay; origin: string; close: () => Promise<void> };

const FIRST_PORT = 8960;
const LAST_ENGINE_CLOSES_WITHIN_MS = 6_000;

function tryListen(host: string, port: number, fetch: (request: Request) => Response | Promise<Response>) {
  try {
    return Bun.serve({ hostname: host, port, idleTimeout: 120, maxRequestBodySize: 30 * 1024 * 1024, fetch });
  } catch (e) {
    if ((e as { code?: string }).code !== 'EADDRINUSE') throw e;
    return null;
  }
}

async function localName(): Promise<string> {
  const given =
    process.platform === 'darwin'
      ? await new Response(
          Bun.spawn(['/usr/sbin/scutil', '--get', 'LocalHostName'], { stderr: 'ignore' }).stdout,
        ).text()
      : '';
  return `${given.trim() || hostname().replace(/\..*$/, '')}.local`;
}
const addresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .flatMap((a) => (a && a.family === 'IPv4' && !a.internal ? [a.address] : []));

export function createPhone(access: Access, handle: Handler) {
  let open: Open | null = null;
  const ports = (): Ports => access.get<Ports>('ports') ?? { local: FIRST_PORT, tailnet: FIRST_PORT };

  // A phone's icon only knows the address it was added from, so an engine that is just closing is given time to let go.
  async function listen(host: string, fetch: (request: Request) => Response | Promise<Response>) {
    const { local } = ports();
    const until = access.get('ports') ? Date.now() + LAST_ENGINE_CLOSES_WITHIN_MS : 0;
    for (;;) {
      const server = tryListen(host, local, fetch);
      if (server) return server;
      if (Date.now() >= until) break;
      await Bun.sleep(100);
    }
    for (let port = local + 1; port < local + 40; port++) {
      const server = tryListen(host, port, fetch);
      if (server) return server;
    }
    throw new Error('No port is free for the phone to connect to');
  }

  async function overTailscale(): Promise<Open> {
    const found = await tailnetName();
    if (!('name' in found)) throw new Error('Tailscale is not ready on this Mac');
    let origin = '';
    const server = await listen('127.0.0.1', (request) => handle(request, origin));
    const local = server.port as number;
    try {
      const tailnet = await publish(found.name, ports().tailnet, `http://127.0.0.1:${local}`);
      access.set('ports', { local, tailnet });
      origin = `https://${found.name}${tailnet === 443 ? '' : `:${tailnet}`}`;
      return {
        way: 'tailscale',
        origin,
        async close() {
          await unpublish(tailnet);
          await server.stop(true);
        },
      };
    } catch (e) {
      await server.stop(true);
      throw e;
    }
  }

  async function overWifi(): Promise<Open> {
    const name = await localName();
    const server = await listen('0.0.0.0', (request) => {
      const { origin, hostname: host } = new URL(request.url);
      const mine = host === name.toLowerCase() || addresses().includes(host);
      return mine ? handle(request, origin) : new Response('Not found', { status: 404 });
    });
    const local = server.port as number;
    access.set('ports', { ...ports(), local });
    return { way: 'wifi', origin: `http://${name.toLowerCase()}:${local}`, close: () => server.stop(true) };
  }

  const stop = async () => {
    const was = open;
    open = null;
    await was?.close();
  };

  return {
    stop,
    async start(way: PhoneWay) {
      if (open?.way === way) return;
      await stop();
      open = way === 'tailscale' ? await overTailscale() : await overWifi();
    },
    async state(): Promise<PhoneAccess> {
      const tailnet = await tailnetName();
      return {
        way: open?.way ?? null,
        address: open?.origin ?? '',
        tailscale: 'name' in tailnet ? 'ready' : tailnet.missing,
        devices: access.sessions().map(({ hash, device, seenAt }) => ({ id: hash, name: device, seenAt })),
      };
    },
    invite() {
      if (!open) return null;
      const { code, expiresAt } = invitation(access);
      return { code, expiresAt, link: `${open.origin}/join#${code}` };
    },
  };
}
