import { type Api, github } from './github';

export const ATTEMPTS = 8;
const STATUS = 'Mac app';

type Run = {
  id: number;
  run_attempt: number;
  event: string;
  head_branch: string;
  head_sha: string;
  workflow_id: number;
  head_repository: { id: number } | null;
};
type Job = { id: number; name: string; conclusion: string | null; steps: unknown[] };

async function neverStarted(api: Api, job: Job) {
  if (job.conclusion !== 'cancelled' || job.steps.length) return false;
  const notes = (await api('GET', `check-runs/${job.id}/annotations`)) as { message: string }[];
  return notes.some((note) => note.message.includes('was not acquired by Runner'));
}

async function isReplaced(api: Api, run: Run) {
  const query = new URLSearchParams({ event: run.event, branch: run.head_branch, per_page: '100' });
  const { workflow_runs: runs } = (await api(
    'GET',
    `actions/workflows/${run.workflow_id}/runs?${query}`,
  )) as {
    workflow_runs: Run[];
  };
  return runs.some((other) => other.id > run.id && other.head_repository?.id === run.head_repository?.id);
}

export async function findMac(api: Api, run: Run) {
  const { jobs } = (await api('GET', `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`)) as {
    jobs: Job[];
  };
  const mac = jobs.find((job) => job.name === 'mac');
  if (!mac) return 'No Mac job in this run';

  if (mac.conclusion === 'success' || mac.conclusion === 'failure') {
    const { statuses } = (await api('GET', `commits/${run.head_sha}/status`)) as {
      statuses: { context: string }[];
    };
    if (!statuses.some((status) => status.context === STATUS)) return 'The Mac job ran';
    await api('POST', `statuses/${run.head_sha}`, {
      context: STATUS,
      state: mac.conclusion,
      description: mac.conclusion === 'success' ? 'Tested after all' : 'Failed on a Mac',
    });
    return 'The Mac job ran after all';
  }

  if (!(await neverStarted(api, mac))) return 'Not for want of a Mac';
  if (await isReplaced(api, run)) return 'A newer run replaces this one';

  const givesUp = run.run_attempt >= ATTEMPTS;
  if (givesUp) {
    await api('POST', `statuses/${run.head_sha}`, {
      context: STATUS,
      state: 'pending',
      description: `Not tested: GitHub had no free Mac in ${run.run_attempt} attempts`,
    });
  }
  await api('POST', `actions/jobs/${mac.id}/rerun`);
  return givesUp ? 'Left out: no Mac was free' : `Asked for a Mac again after attempt ${run.run_attempt}`;
}

if (import.meta.main) {
  const { workflow_run } = await Bun.file(process.env.GITHUB_EVENT_PATH ?? '').json();
  console.log(await findMac(github, workflow_run));
}
