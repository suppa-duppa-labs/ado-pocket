import { ado, origin } from '../test/env';
import { ana } from '../test/fake-ado';
import { addManyFiles } from '../test/many-files';
import { addManyPrs } from '../test/many-prs';
import { signIn } from '../test/session';

// The server reads its settings as it loads, and without those of the tests it would open the real data.
const { front } = await import('../server/index');
const { settings } = await import('../server/settings');
const { openAccess } = await import('../server/front/access');

const [home] = front.spaces.list();
if (home?.adoUrl !== ado.url || process.env.ADO_TOKEN !== 'fake')
  throw new Error('Tests must use the fake server');

const access = openAccess(settings.dataDir);
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CONTROL_PORT),
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/session') return new Response(signIn(access));
    if (url.pathname === '/setup-link')
      return new Response(`${origin}/setup#${access.get('setupCode') ?? ''}`);
    if (url.pathname === '/deny') {
      ado.state.denied = new Set(url.searchParams.getAll('permission').map(Number));
      await front.spaces.restart(home.account);
    }
    if (url.pathname === '/boards') ado.boards.state.access = url.searchParams.get('access') as 'refused';
    if (url.pathname === '/lose') ado.boards.state.loseAnswers = url.searchParams.get('answers') === 'true';
    if (url.pathname === '/ticket') {
      const { id, ...ticket } = Object.fromEntries(url.searchParams) as Record<string, string>;
      ado.boards.add({ type: 'Bug', state: 'New', title: '', ...ticket, id: Number(id) });
    }
    if (url.pathname === '/ideas') {
      const count = Number(url.searchParams.get('count'));
      const ideas = Array.from({ length: count }, (_, i) => ({ id: 5000 + i, title: `Idea ${i + 1}` }));
      const common = { type: 'User Story', state: 'New', area: '\\Payments' };
      ado.boards.add(
        ...ideas.map((idea, i) => ({ ...common, ...idea, ...(i === count - 1 && { to: ana }) })),
      );
    }
    if (url.pathname === '/change') {
      const { id, to, ...fields } = Object.fromEntries(url.searchParams) as Record<string, string>;
      ado.boards.change(Number(id), { ...fields, ...(to === 'ana' && { to: ana }) });
    }
    if (url.pathname === '/commit') {
      const {
        branch = '',
        lines = '1',
        body = 'More\n'.repeat(Number(lines)),
      } = Object.fromEntries(url.searchParams);
      ado.commit(
        branch,
        url.searchParams.getAll('path').map((path) => ({ path, body })),
      );
    }
    if (url.pathname === '/thread') {
      const { pr, says = 'One more thing', hoursAgo = '0', path } = Object.fromEntries(url.searchParams);
      const at = new Date(Date.now() - Number(hoursAgo) * 3_600_000).toISOString();
      return new Response(`${ado.addThread(Number(pr), ana, says, at, path).id}`);
    }
    if (url.pathname === '/reply') {
      const { pr, thread, says = '' } = Object.fromEntries(url.searchParams);
      const found = ado.state.threads.get(Number(pr))?.find((t) => t.id === Number(thread));
      found?.comments.push(ado.comment(ana, says, 1));
    }
    if (url.pathname === '/comment') {
      const { ticket, says = '' } = Object.fromEntries(url.searchParams);
      ado.boards.addComment(Number(ticket), ana, says);
    }
    if (url.pathname === '/edit') {
      const { pr, draft, status, merge, refusal, description } = Object.fromEntries(url.searchParams);
      const found = ado.state.prs.get(Number(pr));
      if (found && draft) found.isDraft = draft === 'true';
      if (found && description) found.description = description;
      if (found && status) found.status = status as 'completed';
      if (found && merge) found.mergeStatus = merge;
      if (refusal) {
        const path = new RegExp(`^PATCH .*pullRequests/${pr}$`);
        ado.state.failNext = { path, status: 403, message: refusal };
      }
    }
    if (url.pathname === '/fail') {
      const { pr, minutesAgo } = Object.fromEntries(url.searchParams);
      const found = ado.state.prs.get(Number(pr));
      if (found) return new Response(`${ado.pipelines.failOn(found, Number(minutesAgo ?? 5)).build.id}`);
    }
    if (url.pathname === '/many') addManyPrs(ado);
    if (url.pathname === '/folders') addManyFiles(ado);
    if (url.pathname === '/writes') return Response.json(ado.state.writes);
    if (url.pathname === '/pr') return Response.json(ado.state.prs.get(Number(url.searchParams.get('id'))));
    return new Response('ok');
  },
});
