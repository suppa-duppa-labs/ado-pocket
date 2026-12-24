import { hostname, networkInterfaces } from 'node:os';
import type { PhoneAccess, PhoneWay } from '../../shared/types';
import type { Access } from '../access';
import { invitation } from '../auth';
import { publish, tailnetName, unpublish } from './tailscale';

type Handler = (request: Request, origin: string) => Response | Promise<Response>;
type Ports = { local: number; tailnet: number };
type Open = { way: PhoneWay; origin: string; close: () => Promise<void> };

const FIRST_PORT = 8960;

function listen(host: string, port: number, fetch: (request: Request) => Response | Promise<Response>) {
  const options = { hostname: host, idleTimeout: 120, maxRequestBodySize: 30 * 1024 * 1024, fetch };
  for (let at = port; at < port + 40; at++) {
    try {
      return Bun.serve({ ...options, port: at });
    } catch (e) {
      if ((e as { code?: string }).code !== 'EADDRINUSE') throw e;
    }
  }
  throw new Error('No port is free for the phone to connect to');
}

const localName = () => `${hostname().replace(/\.local$/, '')}.local`;
const addresses = () =>
  Object.values(networkInterfaces())
    .flat()
    .flatMap((a) => (a && a.family === 'IPv4' && !a.internal ? [a.address] : []));

export function createPhone(access: Access, handle: Handler) {
  let open: Open | null = null;
  const ports = (): Ports => access.get<Ports>('ports') ?? { local: FIRST_PORT, tailnet: FIRST_PORT };

  async function overTailscale(): Promise<Open> {
    const found = await tailnetName();
    if (!('name' in found)) throw new Error('Tailscale is not ready on this Mac');
    let origin = '';
    const server = listen('127.0.0.1', ports().local, (request) => handle(request, origin));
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

  function overWifi(): Open {
    const server = listen('0.0.0.0', ports().local, (request) => {
      const { origin, hostname: host } = new URL(request.url);
      const mine = host.toLowerCase() === localName().toLowerCase() || addresses().includes(host);
      return mine ? handle(request, origin) : new Response('Not found', { status: 404 });
    });
    const local = server.port as number;
    access.set('ports', { ...ports(), local });
    return { way: 'wifi', origin: `http://${localName()}:${local}`, close: () => server.stop(true) };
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
      open = way === 'tailscale' ? await overTailscale() : overWifi();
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
