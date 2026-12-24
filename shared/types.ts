export type Vote = 10 | 5 | 0 | -5 | -10;
export type PrStatus = 'active' | 'completed' | 'abandoned';
export type Group = 'review' | 'mine' | 'other';
export type MergeStrategy = 'noFastForward' | 'squash' | 'rebase' | 'rebaseMerge';
export type ThreadStatus = 'active' | 'pending' | 'fixed' | 'wontFix' | 'closed' | 'byDesign' | 'unknown';
export type CheckState = 'passed' | 'failed' | 'running' | 'waiting';
export type Side = 'left' | 'right';

export type Person = { id: string; name: string };
export type Reviewer = Person & { vote: Vote; required: boolean; team: boolean };
export type Repo = { id: string; name: string; short: string; defaultBranch: string };

export type PrSummary = {
  id: number;
  repo: Repo;
  title: string;
  author: Person;
  status: PrStatus;
  isDraft: boolean;
  source: string;
  target: string;
  createdAt: string;
  closedAt: string | null;
  reviewers: Reviewer[];
  group: Group;
  conflicts: boolean;
  autoComplete: boolean;
  headSha: string;
  activeThreads: number;
  failedChecks: number;
  unread: boolean;
};

export type Check = {
  id: string;
  name: string;
  state: CheckState;
  blocking: boolean;
  url: string | null;
  run: number | null;
  canRequeue: boolean;
};

export type Comment = {
  id: number;
  author: Person;
  content: string;
  createdAt: string;
  edited: boolean;
  likes: Person[];
  mine: boolean;
};

export type ThreadAnchor = { path: string; side: Side; start: number; end: number } | { path: string };

export type Thread = {
  id: number;
  status: ThreadStatus;
  anchor: ThreadAnchor | null;
  comments: Comment[];
};

export type TimelineEvent = {
  id: number;
  at: string;
  kind: 'vote' | 'push' | 'reviewers' | 'status' | 'other';
  actor: Person | null;
  text: string;
};

export type Update = { id: number; head: string; base: string; at: string; author: Person };
export type Commit = { sha: string; subject: string; body: string; author: string; at: string };
export type WorkItem = { id: number; title: string; type: string; state: string; url: string };

export type CompletionDefaults = {
  strategy: MergeStrategy;
  deleteSource: boolean;
  transitionWorkItems: boolean;
  message: string;
};

export type PrDetail = PrSummary & {
  description: string;
  baseSha: string;
  updates: Update[];
  commits: Commit[];
  checks: Check[];
  threads: Thread[];
  timeline: TimelineEvent[];
  workItems: WorkItem[];
  labels: string[];
  conflictFiles: string[];
  canMerge: boolean;
  canEdit: boolean;
  canBypass: boolean;
  completion: CompletionDefaults;
  lastVotedUpdate: number | null;
  mergeError: string | null;
  mentions: Record<string, string>;
  url: string;
};

export type FileStatus = 'added' | 'deleted' | 'modified' | 'renamed';
export type ChangedFile = {
  path: string;
  oldPath: string | null;
  status: FileStatus;
  oldSha: string | null;
  newSha: string | null;
  additions: number;
  deletions: number;
  binary: boolean;
  viewed: boolean;
};

export type Token = [text: string, cls?: string, changed?: 1];
export type DiffLine = { t: ' ' | '+' | '-'; o: number | null; n: number | null; s: Token[] };
export type Hunk = { context: string; oldStart: number; newStart: number; lines: DiffLine[] };
export type FileDiff =
  | { kind: 'text'; hunks: Hunk[]; newTotal: number; longest: number }
  | { kind: 'image'; old: string | null; new: string | null }
  | { kind: 'binary' }
  | { kind: 'unchanged' };

export type Draft = { id: string; prId: number; anchor: ThreadAnchor | null; content: string };

export type NewComment = { anchor: ThreadAnchor | null; content: string };

export type Session = {
  signedIn: boolean;
  signIn: 'passkey' | 'code';
  needsSetup: boolean;
  me: Person | null;
  azure: 'ok' | 'expired';
  adoUrl: string;
  pushKey: string;
};

export type ServerEvent =
  | { type: 'list' }
  | { type: 'pr'; id: number }
  | { type: 'runs' }
  | { type: 'run'; id: number }
  | { type: 'azure' }
  | { type: 'alert'; about: string; title: string; body: string; path: string };

export type RunState =
  'queued' | 'waiting' | 'running' | 'passed' | 'warning' | 'failed' | 'canceled' | 'skipped';
export type RunKind = 'deployments' | 'all';

export type Pipeline = {
  id: number;
  name: string;
  repoId: string;
  repo: string;
  deploys: boolean;
  canRun: boolean;
};
export type GitRef = { name: string; tag: boolean };
export type Parameter = {
  name: string;
  label: string;
  kind: 'text' | 'number' | 'boolean' | 'choice';
  initial: string;
  choices: string[];
};

type Timed = { state: RunState; startedAt: string | null; finishedAt: string | null };
export type StageSummary = { ref: string; name: string; state: RunState };
export type RunSummary = Timed & {
  id: number;
  number: string;
  pipeline: Pick<Pipeline, 'id' | 'name' | 'repoId'>;
  title: string;
  ref: GitRef | null;
  sha: string;
  by: Person | null;
  queuedAt: string;
  stages: StageSummary[];
  needsMe: boolean;
};

export type Step = Timed & { id: string; name: string; log: number | null; errors: string[] };
export type Job = Timed & { id: string; name: string; steps: Step[] };
export type Approval = { id: string; instructions: string; mine: boolean; approvers: string[] };
export type Stage = StageSummary & Timed & { attempt: number; jobs: Job[]; approval: Approval | null };
export type RunChange = { sha: string; subject: string; author: string; pr: number | null };
export type RunDetail = Omit<RunSummary, 'stages'> & {
  stages: Stage[];
  canRun: boolean;
  canCancel: boolean;
  parameters: Record<string, string>;
  changes: RunChange[];
  url: string;
};

export type LogLine = [text: string, kind?: 'section' | 'command' | 'error' | 'warning'];
export type StepLog = { lines: LogLine[]; skipped: number };

export type Deployment = {
  pipeline: Pick<Pipeline, 'id' | 'name' | 'repoId'>;
  live: RunSummary | null;
  liveAt: string | null;
  latest: { run: number; number: string; state: RunState } | null;
};
export type Environment = { id: number; name: string; deployments: Deployment[] };

export type AzureOrganization = {
  name: string;
  tenant: string | null;
  signIn: boolean;
  projects: { id: string; name: string }[];
};
export type DesktopState = { cli: boolean; git: boolean };
export type BrowserSignIn = { state: 'waiting' | 'done' | 'failed' };
export type PhoneWay = 'tailscale' | 'wifi';
export type PhoneAccess = {
  way: PhoneWay | null;
  address: string;
  tailscale: 'ready' | 'app' | 'connection' | 'https';
  devices: { id: string; name: string; seenAt: number }[];
};
