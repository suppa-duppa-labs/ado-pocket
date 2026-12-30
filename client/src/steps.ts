import type { QueryClient } from '@tanstack/react-query';
import type { ChangedFile, Following, PrDetail, Reviewer, RunDetail } from '../../shared/types';
import type { History, Lasting, Step } from './history';
import type { SpacePrefs, SpacePrefsStore } from './prefs';
import type { Call, Method } from './request';
import { parsePath } from './router';

export const CHANGED = 'This was changed meanwhile, so it was left as it is';

type Space = {
  call: Call;
  queryClient: QueryClient;
  path: () => string;
  /** Resolves once the history of the ticket's moves knows that this app changed the ticket. */
  ownTicket: (id: number) => Promise<void>;
};

const COMMENTS: Lasting = { lasting: 'Comments' };
const OTHER: Lasting = { lasting: 'The last action' };
const lasting: [RegExp, Lasting | null][] = [
  [/\/(seen|attachments|restart-merge|refresh)$|^\/push$/, null],
  [/^\/prs\/\d+\/(threads(\/\d+\/comments(\/\d+)?)?|drafts\/[^/]+)$|^\/tickets\/\d+\/comments/, COMMENTS],
  [/^\/prs\/\d+\/(review|vote)$/, { lasting: 'Reviews' }],
  [/^\/prs\/\d+\/(complete|auto-complete)$/, { lasting: 'Merging' }],
  [/^\/runs\/|^\/pipelines\/|\/requeue$/, { lasting: 'Pipeline actions' }],
];

const plain = (text: string) => text.replaceAll('\r\n', '\n').trim();
const hasVotes = (pr: PrDetail) => pr.autoComplete || pr.reviewers.some((r) => r.vote !== 0);
const named = (files: ChangedFile[]) =>
  files.length === 1 ? (files[0]?.path.split('/').at(-1) ?? '') : `${files.length} files`;

/** What a request does to a space: a step of its history, something that lasts, or nothing worth going back to. */
export function meaningOf(
  { call, queryClient, path: onScreen, ownTicket }: Space,
  method: Method,
  path: string,
  body?: unknown,
): Step | Lasting | null {
  if (method === 'GET') return null;
  const [, kind, number, part, encoded] =
    /^\/(prs|runs)\/(\d+)(?:\/(reviewers|labels|work-items|follow|viewed)(?:\/([^/]+))?)?$/.exec(path) ?? [];
  const id = Number(number);
  const root = `/${kind}/${number}`;
  const name = decodeURIComponent(encoded ?? '');

  const refresh = (...keys: unknown[][]) =>
    Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
  const said = (text: string) => {
    const shown = parsePath(onScreen());
    return (kind === 'prs' ? shown.pr : shown.run) === id ? text : `${text} (#${id})`;
  };

  /** Between two values, and only from the one that this app left. */
  function between<T>(
    [before, after]: [T, T],
    read: (pr: PrDetail) => T,
    write: (value: T, pr: PrDetail) => Promise<string>,
  ): Step {
    return {
      async go(back) {
        const [now, next] = back ? [after, before] : [before, after];
        try {
          const pr = await call<PrDetail>('GET', root);
          if (JSON.stringify(read(pr)) !== JSON.stringify(now)) throw new Error(CHANGED);
          return said(await write(next, pr));
        } finally {
          refresh(['pr', id], ['prs'], ['found'], ['ticket']);
        }
      },
    };
  }

  if (kind === 'prs' && part === 'labels') {
    const tag = method === 'POST' ? (body as { name: string }).name.trim() : name;
    const has = (pr: PrDetail) => pr.labels.some((l) => l.toLowerCase() === tag.toLowerCase());
    return between([method !== 'POST', method === 'POST'], has, async (on) => {
      if (on) await call('POST', `${root}/labels`, { name: tag });
      else await call('DELETE', `${root}/labels/${encodeURIComponent(tag)}`);
      return `${on ? 'Added' : 'Removed'} the tag ${tag}`;
    });
  }

  if (kind === 'prs' && part === 'work-items') {
    const item = Number(name);
    const has = (pr: PrDetail) => pr.workItems.some((w) => w.id === item);
    return between([method !== 'PUT', method === 'PUT'], has, async (on) => {
      await call(on ? 'PUT' : 'DELETE', `${root}/work-items/${item}`);
      await ownTicket(item);
      return `${on ? 'Linked' : 'Unlinked'} work item ${item}`;
    });
  }

  const cached = queryClient.getQueryData<PrDetail>(['pr', id]);

  if (kind === 'prs' && part === 'reviewers') {
    const was = cached?.reviewers.find((r) => r.id === name);
    let who = was?.name ?? 'the reviewer';
    const reviewer = (pr: PrDetail): Reviewer | undefined => {
      const found = pr.reviewers.find((r) => r.id === name);
      who = found?.name ?? who;
      return found;
    };
    if (method === 'PATCH') {
      const { required } = body as { required: boolean };
      const read = (pr: PrDetail) => reviewer(pr)?.required ?? null;
      return between<boolean | null>([!required, required], read, async (value) => {
        await call('PATCH', path, { required: value });
        return `Made ${who} ${value ? 'required' : 'optional'}`;
      });
    }
    if (method === 'DELETE' && was?.vote !== 0) return { lasting: 'Removing a reviewer who voted' };
    type Asked = { required: boolean; vote: number } | null;
    const asked: Asked = {
      required: method === 'PUT' ? (body as { required: boolean }).required : (was?.required ?? false),
      vote: 0,
    };
    const read = (pr: PrDetail): Asked => {
      const found = reviewer(pr);
      return found ? { required: found.required, vote: found.vote } : null;
    };
    return between<Asked>(method === 'PUT' ? [null, asked] : [asked, null], read, async (value) => {
      if (value) await call('PUT', path, { required: value.required });
      else await call('DELETE', path);
      return `${value ? 'Added' : 'Removed'} ${who}`;
    });
  }

  if (part === 'follow') {
    const on = method === 'PUT';
    return {
      async go(back) {
        try {
          const now = await call<Following | RunDetail>('GET', kind === 'prs' ? path : root);
          if (now.following !== (back ? on : !on)) throw new Error(CHANGED);
          await call(back === on ? 'DELETE' : 'PUT', path);
          if (back === on) return said('No longer following');
          return said(kind === 'prs' ? 'Following to production' : 'Following this run');
        } finally {
          refresh([kind === 'prs' ? 'pr' : 'run', id]);
        }
      },
    };
  }

  if (kind === 'prs' && part === 'viewed') {
    const { files, viewed } = body as { files: ChangedFile[]; viewed: boolean };
    return {
      async go(back) {
        const next = viewed !== back;
        try {
          await call('PUT', path, { files, viewed: next, was: !next });
          return said(`Marked ${named(files)} as ${next ? 'viewed' : 'not viewed'}`);
        } finally {
          refresh(['files', id]);
        }
      },
    };
  }

  if (kind === 'prs' && !part && method === 'PATCH') {
    const change = body as { title?: string; description?: string; isDraft?: boolean; target?: string };
    if (change.target !== undefined) return { lasting: 'Changing the target branch' };
    if (change.isDraft !== undefined) {
      const { isDraft } = change;
      // Azure DevOps drops the votes and the auto-complete of a pull request that becomes a draft.
      if (isDraft && (!cached || hasVotes(cached))) return { lasting: 'Converting a reviewed pull request' };
      return between(
        [!isDraft, isDraft],
        (pr) => pr.isDraft,
        async (draft, pr) => {
          if (draft && hasVotes(pr)) throw new Error('This was reviewed meanwhile, so it stays published');
          await call('PATCH', root, { isDraft: draft });
          return draft ? 'Converted to draft' : 'Published';
        },
      );
    }
    const { title, description } = change;
    if (cached && (title !== undefined || description !== undefined)) {
      type Texts = { title?: string; description?: string };
      const only = (texts: Texts): Texts => ({
        ...(title !== undefined && { title: texts.title }),
        ...(description !== undefined && { description: texts.description }),
      });
      const compared = (texts: Texts) => Object.values(only(texts)).map((text = '') => plain(text));
      const what = Object.keys(only(change)).join(' and ');
      return between([compared(cached), compared(change)], compared, async (value) => {
        const isBefore = JSON.stringify(value) === JSON.stringify(compared(cached));
        await call('PATCH', root, only(isBefore ? cached : change));
        return `${isBefore ? 'Put back' : 'Changed'} the ${what}`;
      });
    }
  }

  const known = lasting.find(([pattern]) => pattern.test(path));
  return known ? known[1] : OTHER;
}

const FILTERS = [
  'repos',
  'prFilters',
  'prAuthor',
  'prReviewer',
  'prTags',
  'prNotAuthors',
  'prNotReviewers',
  'prNotTags',
  'boardMine',
  'boardPeople',
  'boardTypes',
  'boardTags',
] as const satisfies (keyof SpacePrefs)[];

export function withFilterSteps(prefs: SpacePrefsStore, history: History): SpacePrefsStore {
  const filters = () =>
    Object.fromEntries(FILTERS.map((key) => [key, prefs.get()[key]])) as Partial<SpacePrefs>;
  return {
    ...prefs,
    set(change) {
      const before = filters();
      prefs.set(change);
      const after = filters();
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const go = async (back: boolean) => {
        prefs.set(back ? before : after);
        return back ? 'Put back the filters' : 'Changed the filters';
      };
      history.record('filters', { go }, Promise.resolve());
    },
  };
}
