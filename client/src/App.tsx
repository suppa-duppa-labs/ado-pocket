import {
  ArrowRightIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  CommentDiscussionIcon,
  GearIcon,
  GitBranchIcon,
  RepoIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  SyncIcon,
  TagIcon,
} from '@primer/octicons-react';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import type { Person, PrDetail, RunDetail, Session } from '../../shared/types';
import { AzureBanner } from './AzureBanner';
import {
  call,
  useDrafts,
  useFiles,
  usePr,
  usePrAction,
  usePrs,
  useRun,
  useRuns,
  useSession,
  useSetViewed,
} from './api';
import { EditPr, NewPr, type NewPrSeed } from './dialogs/PrForms';
import { Settings } from './dialogs/Settings';
import { ago, plural, since } from './format';
import { Install } from './Install';
import { inRepos, refreshLists, SectionTabs, useRepoFilter } from './ListFrame';
import { useLiveUpdates } from './live';
import { clearNotifications, installed, useNotifications } from './notifications';
import { myVote, PrList } from './PrList';
import { findStep, StepLog, StepTitle } from './pipelines/LogView';
import { NewRun, type RunSeed } from './pipelines/NewRun';
import { RunDialogs } from './pipelines/RunDialogs';
import { RunList } from './pipelines/RunList';
import {
  RunActions,
  type RunDialog,
  RunErrors,
  RunFacts,
  RunHead,
  RunMenu,
  StageTree,
} from './pipelines/RunView';
import { CommitList, DiffPager, DiffPane, FileList } from './pr/Changes';
import { Conversation } from './pr/Conversation';
import { MergeSheet } from './pr/MergeSheet';
import { type PrDialog, PrMenu } from './pr/PrMenu';
import { ReviewForm } from './pr/Review';
import { setPrefs, usePrefs } from './prefs';
import {
  type Compare,
  goUp,
  navigate,
  parsePath,
  paths,
  type Route,
  type Section,
  type Tab,
  useNavigation,
} from './router';
import { Connect, Connected, Join, SignIn } from './SignIn';
import { Bones, Failure, RunIcon, Segmented } from './ui/bits';
import { useMinuteTick, usePhone, useRoomy } from './ui/hooks';
import { Menu } from './ui/Menu';
import { PullRefresh } from './ui/PullRefresh';
import { dismissSheet, Sheet } from './ui/Sheet';
import { Toaster } from './ui/Toast';

export function App() {
  const session = useSession();
  const { route } = useNavigation();
  if (session.isError && !session.data) return <Failure error={session.error} onRetry={session.refetch} />;
  if (route.connect === 'done') return <Connected />;
  if (!session.data) return <div className="splash" />;
  if (!session.data.signedIn) {
    return session.data.signIn === 'code' ? <Join /> : <SignIn session={session.data} setup={route.setup} />;
  }
  if (route.phone === 'join') return <Join />;
  if (route.phone === 'install' && !installed) return <Install />;
  if (route.connect === 'ask') return <Connect />;
  return (
    <>
      {session.data.azure === 'expired' && <AzureBanner />}
      {session.data.me ? (
        <Workspace session={session.data} me={session.data.me} />
      ) : (
        <Failure error={new Error("Can't reach Azure DevOps")} onRetry={session.refetch} />
      )}
      <Toaster />
    </>
  );
}

function useSeen(pr: PrDetail | undefined) {
  const id = pr?.id;
  const unread = pr?.unread;
  useEffect(() => {
    if (!id || !unread) return;
    const mark = () => {
      if (document.visibilityState === 'visible') call('POST', `/prs/${id}/seen`).catch(() => {});
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [id, unread]);
}

function useWaiting(): Record<Section, number> {
  const { repos } = usePrefs();
  const unread = usePrs('active').data?.prs.filter((p) => p.unread && inRepos(repos, p.repo.id)).length;
  const approvals = useRuns('deployments', repos).data?.runs.filter((r) => r.needsMe).length;
  const total = unread === undefined || approvals === undefined ? undefined : unread + approvals;
  useEffect(() => {
    if (total !== undefined) clearNotifications(total);
  }, [total]);
  return { prs: unread ?? 0, pipelines: approvals ?? 0 };
}

function Workspace({ session, me }: { session: Session; me: Person }) {
  const phone = usePhone();
  const { route, trail, animate } = useNavigation();
  const [settings, setSettings] = useState(false);
  const [seed, setSeed] = useState<NewPrSeed | null>(null);
  const [runSeed, setRunSeed] = useState<RunSeed | null>(null);
  const [dialog, setDialog] = useState<PrDialog>(null);
  useLiveUpdates(true);
  const waiting = useWaiting();

  useEffect(() => {
    if (route.setup || route.join || route.phone) navigate('/', { replace: true, animate: false });
  }, [route.setup, route.join, route.phone]);

  const shell = {
    route,
    me,
    waiting,
    onSettings: () => setSettings(true),
    onNew: (s: NewPrSeed = {}) => setSeed(s),
    onRun: (s: RunSeed = {}) => setRunSeed(s),
    onDialog: setDialog,
  };
  const pr = usePr(route.pr).data;
  useSeen(pr);
  const close = () => setDialog(null);
  return (
    <>
      {phone ? <Phone {...shell} trail={trail} animate={animate} /> : <Desktop {...shell} />}
      {settings && <Settings session={session} onClose={() => setSettings(false)} />}
      {seed && <NewPr seed={seed} onClose={() => setSeed(null)} />}
      {runSeed && <NewRun seed={runSeed} onClose={() => setRunSeed(null)} />}
      {pr && dialog === 'edit' && <EditPr pr={pr} onClose={close} />}
      {pr && dialog === 'merge' && <MergeSheet pr={pr} onClose={close} />}
      {pr && dialog === 'review' && (
        <Sheet title="Review" onClose={close}>
          <ReviewForm pr={pr} myVote={myVote(pr, me)} onDone={dismissSheet} />
        </Sheet>
      )}
      <NotificationPrompt session={session} />
    </>
  );
}

function NotificationPrompt({ session }: { session: Session }) {
  const { askedAboutNotifications } = usePrefs();
  const push = useNotifications(session.pushKey);
  if (askedAboutNotifications || !installed || !push.supported || !push.ready || push.on) return null;
  const answer = async (yes: boolean) => {
    if (yes) await push.change(true);
    setPrefs({ askedAboutNotifications: true });
  };
  return (
    <Sheet
      title="Turn on notifications?"
      size="small"
      onClose={() => setPrefs({ askedAboutNotifications: true })}
      footer={
        <>
          <button type="button" className="button" onClick={() => answer(false)}>
            Not now
          </button>
          <button type="button" className="button primary" onClick={() => answer(true)}>
            Turn on
          </button>
        </>
      }
    >
      <span />
    </Sheet>
  );
}

type ShellProps = {
  route: Route;
  me: Person;
  waiting: Record<Section, number>;
  onSettings: () => void;
  onNew: (seed?: NewPrSeed) => void;
  onRun: (seed?: RunSeed) => void;
  onDialog: (d: PrDialog) => void;
};

const compareOf = ({ commit, since }: Route): Compare => ({ commit, since });

type ListsProps = Omit<ShellProps, 'route' | 'onDialog'> & { section: Section; route: Route | null };

function Lists({ section, route, me, waiting, onSettings, onNew, onRun }: ListsProps) {
  const phone = usePhone();
  return (
    <>
      {!phone && <SectionTabs section={section} waiting={waiting} className="side-tabs" />}
      <PrList
        me={me}
        hidden={section !== 'prs'}
        selected={route?.pr ?? null}
        onNew={() => onNew()}
        onSettings={onSettings}
      />
      <RunList
        hidden={section !== 'pipelines'}
        selected={route?.run ?? null}
        onRun={() => onRun()}
        onSettings={onSettings}
      />
      {phone && <SectionTabs section={section} waiting={waiting} className="tab-bar" />}
    </>
  );
}

function Phone({ trail, animate, ...shell }: ShellProps & { trail: string[]; animate: boolean }) {
  const { route } = shell;
  const screens = [...trail.map(parsePath), route];
  const depth = trail.length;
  const held = useRef<Route[]>([]);
  held.current = [...screens, ...held.current.slice(screens.length, screens.length + 1)];
  const levels = Array.from({ length: depth + 2 }, (_, level) => held.current[level]);
  return (
    <div className="stack" data-animate={animate || undefined}>
      {levels.map((screen, level) => (
        <div
          key={level}
          className="screen"
          data-place={level === depth ? 'here' : level < depth ? 'under' : 'ahead'}
          inert={level !== depth}
        >
          {level === 0 && <Lists {...shell} section={screens[0]?.section ?? 'prs'} route={null} />}
          {level > 0 && screen && <Screen {...shell} route={screen} here={level === depth} />}
        </div>
      ))}
    </div>
  );
}

function Screen({ route, here, ...shell }: ShellProps & { here: boolean }) {
  if (route.pr !== null) {
    if (route.file === null) return <PrScreen key={route.pr} {...shell} id={route.pr} route={route} />;
    if (!here) return <LeavingScreen />;
    return (
      <FileScreen id={route.pr} file={route.file} compare={compareOf(route)} onDialog={shell.onDialog} />
    );
  }
  if (route.run === null) return null;
  if (route.step === null) {
    return <RunScreen key={route.run} id={route.run} here={here} onRun={shell.onRun} />;
  }
  return <LogScreen key={route.step} id={route.run} step={route.step} here={here} />;
}

function RunScreen({ id, here, onRun }: { id: number; here: boolean; onRun: ShellProps['onRun'] }) {
  const query = useRun(id, here);
  const run = query.data;
  const [dialog, setDialog] = useState<RunDialog | null>(null);
  return (
    <>
      <header className="nav-bar">
        <button type="button" className="icon-button" aria-label="Back" onClick={goUp}>
          <ChevronLeftIcon size={24} />
        </button>
        <span className="nav-heading">
          <strong className="ellipsis">{run?.pipeline.name ?? `Run ${id}`}</strong>
          {run && <span className="ellipsis">{run.number}</span>}
        </span>
        {run ? <RunMenu run={run} onDialog={setDialog} onRunAgain={onRun} /> : <span className="nav-gap" />}
      </header>
      {query.isError && !run && <Failure error={query.error} onRetry={query.refetch} />}
      {!run && !query.isError && <Bones rows={14} />}
      {run && (
        <>
          <PullRefresh onRefresh={query.refetch}>
            <div className="run-summary">
              <RunHead run={run} />
              <RunErrors run={run} />
            </div>
            <StageTree run={run} selected={null} />
            <div className="run-summary">
              <RunFacts run={run} />
            </div>
          </PullRefresh>
          <RunActions run={run} className="action-bar" onDialog={setDialog} />
          {dialog && <RunDialogs run={run} dialog={dialog} onClose={() => setDialog(null)} />}
        </>
      )}
    </>
  );
}

function LogScreen({ id, step, here }: { id: number; step: string; here: boolean }) {
  const query = useRun(id, here);
  const run = query.data;
  const found = findStep(run, step);
  return (
    <>
      <header className="nav-bar">
        <button type="button" className="icon-button" aria-label="Back" onClick={goUp}>
          <ChevronLeftIcon size={24} />
        </button>
        <span className="nav-heading">
          <strong className="ellipsis">{found?.step.name}</strong>
          <span className="ellipsis">{found?.stage.name || run?.pipeline.name}</span>
        </span>
        <span className="nav-gap" />
      </header>
      {query.isError && !run && <Failure error={query.error} onRetry={query.refetch} />}
      {!run && !query.isError && <Bones rows={18} />}
      {run && <StepLog run={run} step={step} />}
    </>
  );
}

function LeavingScreen() {
  return <header className="nav-bar" />;
}

type PrScreenProps = Pick<ShellProps, 'route' | 'me' | 'onNew' | 'onDialog'> & { id: number };

function PrScreen({ id, route, me, onNew, onDialog }: PrScreenProps) {
  const query = usePr(id);
  const pr = query.data;
  const { tab } = route;
  const shown = compareOf(route);
  const files = useFiles(pr, shown).data?.files.length;
  const conversation = pr ? pr.threads.length : 0;
  const options: { value: Tab; label: React.ReactNode }[] = [
    { value: 'conversation', label: <TabLabel text="Conversation" count={conversation} /> },
    { value: 'changes', label: <TabLabel text="Changes" count={files} /> },
    { value: 'commits', label: <TabLabel text="Commits" count={pr?.commits.length} /> },
  ];
  return (
    <>
      <header className="nav-bar">
        <button type="button" className="icon-button" aria-label="Back" onClick={goUp}>
          <ChevronLeftIcon size={24} />
        </button>
        <span className="nav-heading">
          <strong className="ellipsis">{pr?.title ?? `#${id}`}</strong>
          {pr && (
            <span>
              #{id} {pr.repo.short}
            </span>
          )}
        </span>
        {pr && (
          <PrMenu
            pr={pr}
            onDialog={onDialog}
            onNewFrom={(source, title) => onNew({ repoId: pr.repo.id, source, title, target: pr.target })}
          />
        )}
      </header>
      <div className="nav-tabs">
        <Segmented
          label="Section"
          value={tab}
          options={options}
          onChange={(t) => navigate(paths.pr(id, t), { replace: true, animate: false })}
        />
      </div>
      {query.isError && !pr && <Failure error={query.error} onRetry={query.refetch} />}
      {!pr && !query.isError && <Bones rows={14} />}
      {pr && (
        <div className="tab-panels">
          <div className="tab-panel" hidden={tab !== 'conversation'}>
            <PullRefresh onRefresh={query.refetch}>
              <Conversation pr={pr} focus={route.thread} />
            </PullRefresh>
          </div>
          <div className="tab-panel" hidden={tab !== 'changes'}>
            <PullRefresh onRefresh={query.refetch}>
              <FileList pr={pr} compare={shown} selected={null} />
            </PullRefresh>
          </div>
          <div className="tab-panel" hidden={tab !== 'commits'}>
            <PullRefresh onRefresh={query.refetch}>
              <CommitList pr={pr} selected={shown.commit} />
            </PullRefresh>
          </div>
        </div>
      )}
      {pr?.status === 'active' && <PrActions pr={pr} me={me} onDialog={onDialog} />}
    </>
  );
}

function TabLabel({ text, count }: { text: string; count: number | undefined }) {
  return (
    <>
      {text}
      {count ? <span className="count">{count}</span> : null}
    </>
  );
}

function PrActions({ pr, me, onDialog }: { pr: PrDetail; me: Person; onDialog: (d: PrDialog) => void }) {
  const act = usePrAction(pr.id);
  const drafts = useDrafts(pr.id).data?.length ?? 0;
  const mine = pr.group === 'mine';
  const vote = myVote(pr, me);
  const reviewLabel =
    drafts > 0 ? `Post ${plural(drafts, 'comment')}` : vote === 0 ? 'Review' : 'Change review';
  const mergeFirst = mine || vote >= 5;
  const review = pr.canEdit && (!mine || drafts > 0) && (
    <button
      key="review"
      type="button"
      className={`button big ${mergeFirst && drafts === 0 ? '' : 'primary'}`}
      onClick={() => onDialog('review')}
    >
      {reviewLabel}
    </button>
  );
  const merge = pr.isDraft
    ? mine &&
      pr.canEdit && (
        <button
          key="publish"
          type="button"
          className="button big primary"
          onClick={() => act('PATCH', '', { isDraft: false })}
        >
          Publish
        </button>
      )
    : pr.canMerge && (
        <button
          key="merge"
          type="button"
          className={`button big ${mergeFirst && drafts === 0 ? 'primary' : ''}`}
          onClick={() => onDialog('merge')}
        >
          {pr.autoComplete ? 'Auto-complete on' : 'Merge'}
        </button>
      );
  if (!review && !merge) return null;
  return <footer className="action-bar">{mergeFirst ? [review, merge] : [merge, review]}</footer>;
}

type FileScreenProps = { id: number; file: string; compare: Compare; onDialog: (d: PrDialog) => void };

function FileScreen({ id, file, compare, onDialog }: FileScreenProps) {
  const pr = usePr(id).data;
  const set = useFiles(pr, compare);
  const drafts = useDrafts(id).data?.length ?? 0;
  if (!pr || !set.data) {
    return (
      <>
        <LeavingScreen />
        {set.isError ? <Failure error={set.error} onRetry={set.refetch} /> : <Bones rows={16} />}
      </>
    );
  }
  return (
    <DiffPager
      key={`${set.data.base}${set.data.head}`}
      pr={pr}
      set={set.data}
      compare={compare}
      selected={file}
      review={
        drafts > 0 &&
        pr.status === 'active' && (
          <button type="button" className="button big" onClick={() => onDialog('review')}>
            Post {drafts}
          </button>
        )
      }
    />
  );
}

function useResize(name: 'listWidth' | 'filesWidth') {
  const prefs = usePrefs();
  const [width, setWidth] = useState(Math.max(270, prefs[name]));
  const latest = useRef(width);
  const start = (e: PointerEvent<HTMLElement>) => {
    e.preventDefault();
    const from = e.clientX;
    const initial = latest.current;
    const move = (ev: globalThis.PointerEvent) => {
      latest.current = Math.min(560, Math.max(270, initial + ev.clientX - from));
      setWidth(latest.current);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener(
      'pointerup',
      () => {
        window.removeEventListener('pointermove', move);
        setPrefs({ [name]: latest.current });
      },
      { once: true },
    );
  };
  return { width, handle: <div className="resizer" onPointerDown={start} aria-hidden="true" /> };
}

function useFileKeys(pr: PrDetail | undefined, route: Route) {
  const set = useFiles(pr, compareOf(route)).data;
  const setViewed = useSetViewed(pr?.id ?? 0);
  useEffect(() => {
    if (!pr || !set) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || target.closest('input, textarea, select, dialog')) return;
      const at = set.files.findIndex((f) => f.path === route.file);
      const go = (i: number) => {
        const next = set.files[i];
        if (next) navigate(paths.file(pr.id, next.path, compareOf(route)), { replace: at >= 0 });
      };
      if (e.key === 'j' || e.key === 'ArrowDown') go(at + 1);
      else if ((e.key === 'k' || e.key === 'ArrowUp') && at > 0) go(at - 1);
      else if (e.key === 'v' && set.files[at]) setViewed([set.files[at]], !set.files[at].viewed);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pr, set, route, setViewed]);
}

function Desktop(shell: ShellProps) {
  const { route, me, onSettings, onNew, onRun, onDialog } = shell;
  useMinuteTick();
  const roomy = useRoomy();
  const { listOpen } = usePrefs();
  const [peek, setPeek] = useState(false);
  const list = useResize('listWidth');
  const side = useResize('filesWidth');
  const prQuery = usePr(route.pr);
  const runQuery = useRun(route.run);
  const pr = prQuery.data;
  const run = runQuery.data;
  const query = route.run === null ? prQuery : runQuery;
  const opened = route.pr ?? route.run;
  const filter = useRepoFilter();
  const refreshed = usePrs('active').data?.refreshedAt;
  const [fetching, setFetching] = useState(false);
  const showList = opened === null || (roomy ? listOpen : peek);
  useFileKeys(pr, route);
  useEffect(() => setPeek(false), [opened]);

  const fetchNow = async () => {
    setFetching(true);
    await refreshLists();
    if (opened !== null) await query.refetch();
    setFetching(false);
  };
  const toggleList = () => (roomy ? setPrefs({ listOpen: !listOpen }) : setPeek(!peek));
  const ListIcon = showList ? SidebarExpandIcon : SidebarCollapseIcon;
  const current = pr ? { name: pr.source, tag: false } : run?.ref;

  return (
    <div className="desktop">
      <header className="toolbar">
        <div className="toolbar-end">
          <button
            type="button"
            className="toolbar-button"
            aria-label={showList ? 'Hide list' : 'Show list'}
            disabled={opened === null}
            onClick={toggleList}
          >
            <ListIcon />
          </button>
          <Menu title="Repositories" items={filter.items} className="toolbar-button pick">
            <RepoIcon />
            <span className="ellipsis">{filter.label}</span>
            <ChevronDownIcon size={12} />
          </Menu>
        </div>
        <div className="toolbar-branch">
          {current && (
            <>
              {current.tag ? <TagIcon /> : <GitBranchIcon />}
              <strong className="ellipsis">{current.name}</strong>
              {pr && (
                <>
                  <ArrowRightIcon size={12} aria-label="into" />
                  <span className="ellipsis">{pr.target}</span>
                </>
              )}
            </>
          )}
        </div>
        <div className="toolbar-end">
          <button
            type="button"
            className="toolbar-button"
            aria-label="Refresh"
            title={refreshed ? `Refreshed ${since(refreshed)}` : undefined}
            disabled={fetching}
            onClick={fetchNow}
          >
            {refreshed && ago(refreshed) !== 'now' && <span>{ago(refreshed)}</span>}
            <SyncIcon className={fetching ? 'spin' : undefined} />
          </button>
          <button type="button" className="toolbar-button" aria-label="Settings" onClick={onSettings}>
            <GearIcon />
          </button>
        </div>
      </header>
      <div className="columns">
        {showList && (
          <div
            className={`column lists ${opened !== null && !roomy ? 'over' : ''}`}
            style={{ width: opened === null && !roomy ? '100%' : list.width }}
          >
            <Lists {...shell} section={route.section} />
            {list.handle}
          </div>
        )}
        {opened !== null && query.isError && !query.data && (
          <Failure error={query.error} onRetry={query.refetch} />
        )}
        {opened !== null && !query.data && !query.isError && <Bones rows={14} />}
        {pr && (
          <>
            <div className="column" style={{ width: side.width }}>
              <Sidebar pr={pr} me={me} route={route} onDialog={onDialog} />
              {side.handle}
            </div>
            <main className="main" onPointerDown={() => setPeek(false)}>
              <MainPane pr={pr} route={route} onDialog={onDialog} onNew={onNew} />
            </main>
          </>
        )}
        {run && (
          <RunColumns
            key={run.id}
            run={run}
            step={route.step}
            onRun={onRun}
            width={side.width}
            handle={side.handle}
            onTouchMain={() => setPeek(false)}
          />
        )}
        {opened === null && roomy && <main className="main blank" />}
      </div>
    </div>
  );
}

type RunColumnsProps = {
  run: RunDetail;
  step: string | null;
  onRun: ShellProps['onRun'];
  width: number;
  handle: React.ReactNode;
  onTouchMain: () => void;
};

function RunColumns({ run, step, onRun, width, handle, onTouchMain }: RunColumnsProps) {
  const [dialog, setDialog] = useState<RunDialog | null>(null);
  return (
    <>
      <div className="column" style={{ width }}>
        <section className="pane" aria-label="Stages">
          <button
            type="button"
            className="conversation-row"
            aria-current={step === null || undefined}
            onClick={() => navigate(paths.run(run.id))}
          >
            <RunIcon state={run.state} />
            <span className="ellipsis">{run.pipeline.name}</span>
            <span className="ellipsis tone-muted">{run.number}</span>
          </button>
          <div className="scroll">
            <StageTree run={run} selected={step} />
          </div>
          <RunActions run={run} className="side-foot side-pair" onDialog={setDialog} />
        </section>
        {handle}
      </div>
      <main className="main" onPointerDown={onTouchMain}>
        {step ? (
          <>
            <header className="diff-head">
              <StepTitle run={run} step={step} />
            </header>
            <StepLog key={step} run={run} step={step} />
          </>
        ) : (
          <div className="scroll">
            <div className="main-menu">
              <RunMenu run={run} onDialog={setDialog} onRunAgain={onRun} />
            </div>
            <div className="run-summary">
              <RunHead run={run} />
              <RunErrors run={run} />
              <RunFacts run={run} />
            </div>
          </div>
        )}
      </main>
      {dialog && <RunDialogs run={run} dialog={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}

type SidebarProps = Pick<ShellProps, 'route' | 'me' | 'onDialog'> & { pr: PrDetail };

function Sidebar({ pr, me, route, onDialog }: SidebarProps) {
  const act = usePrAction(pr.id);
  const compare = compareOf(route);
  const files = useFiles(pr, compare).data?.files.length;
  const drafts = useDrafts(pr.id).data?.length ?? 0;
  const [tab, setTab] = useState<'changes' | 'commits'>('changes');
  useEffect(() => setTab('changes'), [route.commit, pr.id]);
  const mine = pr.group === 'mine';
  const talking = route.tab === 'conversation';
  return (
    <section className="pane" aria-label="Files">
      <div className="side-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>
          <TabLabel text="Changes" count={files} />
        </button>
        <button type="button" role="tab" aria-selected={tab === 'commits'} onClick={() => setTab('commits')}>
          <TabLabel text="Commits" count={pr.commits.length} />
        </button>
      </div>
      <button
        type="button"
        className="conversation-row"
        aria-current={talking || undefined}
        onClick={() => navigate(paths.pr(pr.id))}
      >
        <CommentDiscussionIcon />
        <span>Conversation</span>
        {pr.threads.length > 0 && <span className="count">{pr.threads.length}</span>}
      </button>
      <div className="scroll">
        {tab === 'changes' ? (
          <FileList pr={pr} compare={compare} selected={route.file} />
        ) : (
          <CommitList pr={pr} selected={route.commit} />
        )}
      </div>
      {pr.status === 'active' && (pr.canEdit || pr.canMerge) && (
        <footer className="side-foot">
          {pr.canEdit && (!mine || drafts > 0) && (
            <ReviewForm key={`${pr.id}${pr.isDraft}`} pr={pr} myVote={myVote(pr, me)} />
          )}
          {pr.isDraft && mine && pr.canEdit ? (
            <button
              type="button"
              className="button primary wide"
              onClick={() => act('PATCH', '', { isDraft: false })}
            >
              Publish
            </button>
          ) : (
            !pr.isDraft &&
            pr.canMerge && (
              <button
                type="button"
                className={`button wide ${mine && drafts === 0 ? 'primary' : ''}`}
                onClick={() => onDialog('merge')}
              >
                <span className="ellipsis">
                  {pr.autoComplete ? 'Auto-complete on' : 'Merge into '}
                  {!pr.autoComplete && <strong>{pr.target}</strong>}
                </span>
              </button>
            )
          )}
        </footer>
      )}
    </section>
  );
}

type MainProps = Pick<ShellProps, 'route' | 'onDialog' | 'onNew'> & { pr: PrDetail };

function MainPane({ pr, route, onDialog, onNew }: MainProps) {
  const compare = compareOf(route);
  const set = useFiles(pr, compare);
  const first = set.data?.files[0]?.path;
  useEffect(() => {
    if (route.tab === 'changes' && !route.file && first && !set.isPlaceholderData) {
      navigate(paths.file(pr.id, first, compare), { replace: true });
    }
  });
  if (route.tab !== 'changes') {
    return (
      <div className="scroll">
        <div className="main-menu">
          <PrMenu
            pr={pr}
            onDialog={onDialog}
            onNewFrom={(source, title) => onNew({ repoId: pr.repo.id, source, title, target: pr.target })}
          />
        </div>
        <Conversation key={pr.id} pr={pr} focus={route.thread} />
      </div>
    );
  }
  if (set.isError && !set.data) return <Failure error={set.error} onRetry={set.refetch} />;
  if (!set.data) return <Bones rows={16} />;
  const file = set.data.files.find((f) => f.path === route.file);
  if (!file) {
    return set.isPlaceholderData || !route.file ? (
      <Bones rows={16} />
    ) : (
      <p className="empty">This file is no longer part of the pull request</p>
    );
  }
  return <DiffPane pr={pr} set={set.data} file={file} />;
}
