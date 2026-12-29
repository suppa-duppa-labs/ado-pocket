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
  url: string;
};
export type LineTotal = { additions: number; deletions: number };
/**
 * `canPublish` is true for an open draft that this person may edit. `activeAt` is when someone last pushed,
 * commented or voted, and is null where the comments were not read. `tags` are those of the title and those
 * of Azure DevOps, and is null for a closed one, whose latter are not known.
 */
export type ListedPr = PrSummary & {
  lines: LineTotal | null;
  canPublish: boolean;
  activeAt: string | null;
  tags: string[] | null;
};
/** `complete` is false while pull requests that match may still be missing. */
export type FoundPrs = { prs: ListedPr[]; more: boolean; complete: boolean; project: string };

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

/** `unknown` is when Azure DevOps tried and could not tell. */
export type MergeState = 'clean' | 'conflicts' | 'checking' | 'unknown';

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
  mergeState: MergeState;
  conflictFiles: string[];
  canMerge: boolean;
  canEdit: boolean;
  canBypass: boolean;
  completion: CompletionDefaults;
  lastVotedUpdate: number | null;
  mergeError: string | null;
  mentions: Record<string, string>;
};
export type Following = { following: boolean; canFollow: boolean };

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
  test: boolean;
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

export type CodeFile =
  | { kind: 'text'; sha: string; total: number; longest: number }
  | { kind: 'image' | 'binary' | 'large' | 'submodule'; sha: string };
export type FoundFiles = { paths: string[]; more: boolean };
/** The part of a line around the first match, which is the token marked as changed. */
export type FoundLine = { n: number; s: Token[] };
export type FoundIn = { path: string; lines: FoundLine[]; more: boolean };
export type FoundCode = { files: FoundIn[]; more: boolean };

export type Suggestion = {
  id: string;
  thread: number;
  comment: number;
  line: number;
  end: number;
  before: Token[][];
  after: Token[][];
  canApply: boolean;
};

/** Where the app shows a commit, or a file as it is in one; `pr` is null when no pull request has the commit. */
export type Place = { pr: number | null; commit: string };

export type Draft = { id: string; prId: number; anchor: ThreadAnchor | null; content: string };

export type NewComment = { anchor: ThreadAnchor | null; content: string };

export type Session = {
  signedIn: boolean;
  signIn: 'passkey' | 'code';
  needsSetup: boolean;
  me: Person | null;
  azure: 'ok' | 'expired';
  adoUrl: string;
  projectUrl: string;
  pushKey: string;
};

export type SpaceState = { me: Person | null };

export type ServerEvent =
  | { type: 'list' }
  | { type: 'pr'; id: number }
  | { type: 'runs' }
  | { type: 'run'; id: number }
  | { type: 'azure' }
  | { type: 'spaces' }
  | { type: 'alert'; about: string; title: string; body: string; path: string };

export type Space = {
  id: string;
  name: string;
  /** The name, and what tells it apart from other spaces with the same one. */
  label: string;
  account: string;
  organization: string;
  project: string;
  /** What Azure DevOps names the project by in some addresses; null for the one in the settings of the server. */
  projectId: string | null;
  adoUrl: string;
  projectUrl: string;
  /** Its pages are the ones without a space in their address. */
  home: boolean;
  /** It comes from the settings of the server, so it cannot be removed. */
  fixed: boolean;
  /** One of eight, another one than the spaces before it have as long as there are any left. */
  hue: number;
  azure: 'ok' | 'expired';
  waiting: number;
};
export type Account = {
  id: string;
  kind: 'microsoft' | 'token';
  name: string;
  /** The only organization that its access token opens. */
  organization: string | null;
  fixed: boolean;
  azure: 'ok' | 'expired';
};
export type Entrance = {
  signedIn: boolean;
  signIn: 'passkey' | 'code';
  needsSetup: boolean;
  pushKey: string;
  /** Whether this device may add, rename and remove spaces. */
  manages: boolean;
  spaces: Space[];
  accounts: Account[];
};
export type NewSpace = { account: string; organization: string; project: string };
/** Without an address the sign-in opens in the browser of this computer. */
export type SignInPrompt = { id: string; url: string; code: string };
export type SignInAnswer = { state: 'waiting' } | { state: 'failed' } | { state: 'done'; account: string };

export type SentAlert = { tag: string; title: string; path: string };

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
export type RunChange = {
  sha: string;
  subject: string;
  author: string;
  pr: number | null;
  link: string | null;
};
export type RunDetail = Omit<RunSummary, 'stages'> & {
  pr: { id: number; title: string } | null;
  stages: Stage[];
  canRun: boolean;
  canCancel: boolean;
  parameters: Record<string, string>;
  changes: RunChange[];
  url: string;
  following: boolean;
};

export type LogLine = [text: string, kind?: 'section' | 'command' | 'error' | 'warning'];
export type StepLog = { lines: LogLine[]; skipped: number };

export type FailedTest = { run: number; id: number; name: string; suite: string; message: string };
export type FailedTests = { tests: FailedTest[]; total: number };
export type TestFailure = {
  name: string;
  suite: string;
  message: string;
  stack: string;
  pictures: { id: number; name: string }[];
};

export type Deployment = {
  pipeline: Pick<Pipeline, 'id' | 'name' | 'repoId'>;
  live: RunSummary | null;
  liveAt: string | null;
  latest: { run: number; number: string; state: RunState } | null;
  waiting: RunChange[];
};
export type Environment = { id: number; name: string; deployments: Deployment[] };

export type AzureOrganization = {
  name: string;
  tenant: string | null;
  signIn: boolean;
  projects: { id: string; name: string }[];
};
export type DesktopState = { cli: boolean; git: boolean };
export type PhoneWay = 'tailscale' | 'wifi';
export type PhoneAccess = {
  way: PhoneWay | null;
  address: string;
  tailscale: 'ready' | 'app' | 'connection' | 'https';
  devices: { id: string; name: string; seenAt: number }[];
};

export type TicketIcon =
  | 'book'
  | 'bug'
  | 'milestone'
  | 'trophy'
  | 'task'
  | 'flask'
  | 'comment'
  | 'flame'
  | 'alert'
  | 'star'
  | 'gear'
  | 'ticket';
export type TicketType = { name: string; icon: TicketIcon; color: string };
export type Team = { id: string; name: string };
export type Card = {
  id: number;
  rev: number;
  title: string;
  type: TicketType;
  assignee: Person | null;
  tags: string[];
  order: number | null;
};
export type Lane = { id: string; name: string };
export type CardGroup = { name: string; lane: string; done: boolean; cards: Card[] };
export type BoardColumn = {
  id: string;
  name: string;
  split: boolean;
  /** The last column shows what changed latest first, so a card has no place of its own in it. */
  latestFirst: boolean;
  types: string[];
  groups: CardGroup[];
  more: boolean;
};
/** The sprint that ended last stays the current one until the next begins. */
export type Sprint = { id: string; name: string; when: 'current' | 'future' | 'past' };
export type Board = {
  team: string;
  level: string;
  levels: string[];
  sprints: Sprint[];
  lanes: Lane[];
  canMove: boolean;
  columns: BoardColumn[];
};
/** `after` and `before` are the tickets to land between; without either, a ticket keeps its rank. */
export type TicketMove = {
  team: string;
  level: string;
  column: string;
  lane: string;
  done: boolean;
  after: number | null;
  before: number | null;
  rev: number;
};
/**
 * `unordered` says why the ticket did move, but not to its place between the others.
 * `from` takes it back there, next to tickets that the board may not show. A ticket that kept its rank needs neither.
 */
export type MovedTicket = {
  rev: number;
  unordered: string | null;
  from: Pick<TicketMove, 'after' | 'before'>;
};

export type TicketRef = {
  id: number;
  title: string;
  type: TicketType;
  state: { name: string; color: string };
};
/** `url` is only there for a pull request of another project, which has to open in Azure DevOps. */
export type TicketPr = Pick<PrSummary, 'id' | 'title' | 'status' | 'isDraft'> & {
  url: string | null;
  link: string;
  canPublish: boolean;
};
/** `editable` is false for HTML that Markdown cannot hold, which editing here would change. */
export type TicketComment = Omit<Comment, 'likes'> & { editable: boolean };
export type SavedTicketComment = { comment: TicketComment; mentions: Record<string, string> };
export type Ticket = TicketRef & {
  rev: number;
  column: string | null;
  assignee: Person | null;
  texts: { name: string; content: string }[];
  comments: TicketComment[];
  canComment: boolean;
  parent: TicketRef | null;
  children: TicketRef[];
  prs: TicketPr[];
  mentions: Record<string, string>;
  url: string;
};
