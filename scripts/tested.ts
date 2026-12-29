import { type Api, github } from './github';

const WORKFLOW = '.github/workflows/check.yml';

type Artifact = {
  workflow_run: { id: number; repository_id: number; head_repository_id: number } | null;
};
type Job = { name: string; status: string; conclusion: string | null };

/** What the checks of a pull request say about exactly these files. A Mac job that still waits counts, because a second one would only wait behind it. */
export async function tested(api: Api, tree: string) {
  const { artifacts } = (await api('GET', `actions/artifacts?name=tree-${tree}&per_page=100`)) as {
    artifacts: Artifact[];
  };
  const found = { web: false, mac: false, runs: [] as number[] };
  for (const { workflow_run: from } of artifacts) {
    // The code of a fork can claim to have tested any files.
    if (!from || from.head_repository_id !== from.repository_id) continue;
    const run = (await api('GET', `actions/runs/${from.id}`)) as { event: string; path: string };
    if (run.event !== 'pull_request' || run.path !== WORKFLOW) continue;
    const { jobs } = (await api('GET', `actions/runs/${from.id}/jobs?per_page=100`)) as { jobs: Job[] };
    const job = (name: string) => jobs.find((j) => j.name === name);
    const web = job('web')?.conclusion === 'success';
    const mac = job('mac');
    const onMac = mac?.conclusion === 'success' || (mac !== undefined && mac.status !== 'completed');
    found.web ||= web;
    found.mac ||= onMac;
    if (web || onMac) found.runs.push(from.id);
  }
  return found;
}

if (import.meta.main) {
  const {
    TREE = '',
    GITHUB_OUTPUT = '',
    GITHUB_STEP_SUMMARY = '',
    GITHUB_SERVER_URL,
    GITHUB_REPOSITORY,
  } = process.env;
  const { web, mac, runs } = await tested(github, TREE);
  await Bun.write(GITHUB_OUTPUT, `web=${web}\nmac=${mac}\n`);
  const links = runs.map((id) => `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${id}`);
  const summary = links.length > 0 ? `The same files were checked in ${links.join(' and ')}` : 'New files';
  await Bun.write(GITHUB_STEP_SUMMARY, `${summary}\n`);
  console.log(`${summary} (web: ${web}, mac: ${mac})`);
}
