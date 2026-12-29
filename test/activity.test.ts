import { afterAll, expect, test } from 'bun:test';
import type { ListedPr } from '../shared/types';
import { ado, origin } from './env';
import { ana, lee, me } from './fake-ado';
import { harness } from './harness';
import { notes } from './many-prs';

const { watcher, cookie, request, close } = harness('activity-data');
afterAll(close);

const read = async (path: string) =>
  ((await (await request(`/api${path}`, { headers: { cookie, origin } })).json()) as { prs: ListedPr[] }).prs;
const at = (minutes: number) => new Date(Date.UTC(2027, 0, 1, 10, minutes)).toISOString();

test('a push, a vote and a comment make a pull request active, and what Azure DevOps does itself does not', async () => {
  const id = 9001;
  ado.addPr({ pullRequestId: id, title: 'Quiet so far', createdBy: me, creationDate: at(0) });
  const activeAt = async () => {
    await watcher.refresh();
    return (await read('/prs')).find((p) => p.id === id)?.activeAt;
  };
  const threads = ado.state.threads.get(id) ?? [];
  try {
    expect(await activeAt()).toBe(at(0));
    threads.push(notes('RefUpdate', me, at(5)));
    expect(await activeAt()).toBe(at(5));
    threads.push(notes('VoteUpdate', ana, at(10)));
    expect(await activeAt()).toBe(at(10));
    const thread = ado.addThread(id, lee, 'Why?', at(15));
    expect(await activeAt()).toBe(at(15));
    thread.comments.push(ado.comment(ana, 'Because', 1, at(20)));
    expect(await activeAt()).toBe(at(20));
    threads.push(notes('MergeAttempt', me, at(30)));
    thread.comments.push({ ...ado.comment(ana, 'Never mind', 1, at(40)), isDeleted: true });
    expect(await activeAt()).toBe(at(20));
  } finally {
    ado.state.prs.delete(id);
    await watcher.refresh();
  }
});

test('says nothing about the activity of closed pull requests, whose comments are not read', async () => {
  const closed = await read('/prs?status=completed');
  expect(closed.length).toBeGreaterThan(0);
  expect(closed.filter((p) => p.activeAt !== null)).toEqual([]);
});
