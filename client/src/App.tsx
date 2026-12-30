import {
  ArrowRightIcon,
  ChevronDownIcon,
  CommentDiscussionIcon,
  GearIcon,
  GitBranchIcon,
  RepoIcon,
  SidebarCollapseIcon,
  SidebarExpandIcon,
  SyncIcon,
  TagIcon,
  XIcon,
} from '@primer/octicons-react';
import { IsRestoringProvider, QueryClientProvider } from '@tanstack/react-query';
import {
  Activity,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { inRepos } from '../../shared/search';
import type { Entrance, Person, PrDetail, RunDetail, Space } from '../../shared/types';
import { AzureBanner } from './AzureBanner';
import {
  useDrafts,
  useFiles,
  usePr,
  usePrAction,
  usePrs,
  useRun,
  useRuns,
  useSession,
  useSetViewed,
  useTeams,
  useTestFailure,
  useTicket,
} from './api';
import { BoardMenu, BoardPane } from './board/Board';
import { TypeIcon } from './board/bits';
import { keepShown } from './board/steady';
import { TicketMenu, TicketTalkButton, TicketView } from './board/Ticket';
import { NoSpace } from './dialogs/AddSpace';
import { EditPr, NewPr, type NewPrSeed } from './dialogs/PrForms';
import { Settings } from './dialogs/Settings';
import { TurnOnNotifications } from './dialogs/TurnOnNotifications';
import { NewsPrompt } from './dialogs/WhatsNew';
import { refreshEntrance, useEntrance } from './entrance';
import { FollowPr, FollowRun } from './Follow';
import { ago, plural, since } from './format';
import { Install } from './Install';
import { refreshLists, SectionTabs, useRepoFilter } from './ListFrame';
import { useCopyLinkKey, useUndoKeys } from './link';
import { useLiveUpdates } from './live';
import { clearNotifications, installed, useNotifications } from './notifications';
import { myVote, PrList } from './PrList';
import { FailedTests, TestLog, TestTitle } from './pipelines/FailedTests';
import { findStep, StepLog, StepTitle } from './pipelines/LogView';
import { NewRun, type RunSeed } from './pipelines/NewRun';
import { PrRuns } from './pipelines/PrRuns';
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
import { CodePane, CodeScreen, SearchPanel, SearchScreen } from './pr/Code';
import { Conversation } from './pr/Conversation';
import { useShownFiles } from './pr/files';
import { MergeSheet } from './pr/MergeSheet';
import { type PrDialog, PrMenu } from './pr/PrMenu';
import { ReviewForm } from './pr/Review';
import { setPrefs, type TalkSide, usePrefs, useSpacePrefs } from './prefs';
import { pressed } from './pressed';
import {
  beneath,
  type Compare,
  enterApp,
  onNavigation,
  parsePath,
  paths,
  type Reading,
  type Route,
  type Section,
  type Tab,
  type TestId,
  useBase,
  useDoorway,
  useNavigation,
} from './router';
import { Connect, Connected, Join, SignIn } from './SignIn';
import { SpaceSwitch, Switching } from './SpaceSwitch';
import { rem, scaled } from './size';
import { SpaceContext, useSpace } from './space';
import { keepPlace, pagesOf, settleSpaces, spaceClient } from './spaces';
import { isFirstNew } from './storage';
import { takeKept, useKept, useKeptPlace, useKeptRef } from './turning';
import { Bones, Failure, RunIcon, Segmented } from './ui/bits';
import { Edge } from './ui/Edge';
import {
  LEAST_TALK,
  USUAL_DIFF,
  useBeside,
  useLow,
  useMinuteTick,
  usePhone,
  usePresses,
  useRoomy,
} from './ui/hooks';
import { KeepShown } from './ui/KeepShown';
import { Menu, RowMenu } from './ui/Menu';
import { NavBar } from './ui/NavBar';
import { PullRefresh } from './ui/PullRefresh';
import { dismissSheet, Sheet } from './ui/Sheet';
import { Toaster } from './ui/Toast';

export function App() {
  const entrance = useEntrance();
  const doorway = useDoorway();
  if (entrance.isError && !entrance.data)
    return <Failure error={entrance.error} onRetry={entrance.refetch} />;
  if (doorway.connect === 'done') return <Connected />;
  if (!entrance.data) return <div className="splash" />;
  if (!entrance.data.signedIn) {
    return entrance.data.signIn === 'code' ? (
      <Join />
    ) : (
      <SignIn entrance={entrance.data} setup={doorway.setup} />
    );
  }
  if (doorway.phone === 'join') return <Join />;
  if (doorway.phone === 'install' && !installed) return <Install />;
  if (doorway.connect === 'ask') return <Connect />;
  return (
    <>
      <Spaces entrance={entrance.data} />
      <Switching spaces={entrance.data.spaces} />
      <NotificationPrompt pushKey={entrance.data.pushKey} />
      <RowMenu />
      <Toaster />
    </>
  );
}

function Spaces({ entrance }: { entrance: Entrance }) {
  const { spaces } = entrance;
  const base = useBase();
  const doorway = useDoorway();
  const settled = useSettledSpaces(spaces);
  const [visited, setVisited] = useState<string[]>([]);
  const current = spaces.find((s) => pagesOf(s) === base);
  const first = spaces.find((s) => s.home) ?? spaces[0];
  const passing = doorway.setup || doorway.join || doorway.phone !== null;
  useEffect(() => {
    if (passing) enterApp();
    else if (settled && !current && first) spaceClient(first).navigation.show({ replace: true });
  }, [passing, settled, current, first]);
  if (current && !visited.includes(current.id)) setVisited([...visited, current.id]);
  if (!settled) return <div className="splash" />;
  if (spaces.length === 0) return <NoSpace manages={entrance.manages} />;
  return spaces
    .filter((s) => visited.includes(s.id))
    .map((space) => (
      <Activity key={space.id} mode={space === current ? 'visible' : 'hidden'}>
        <SpaceFrame space={space} />
      </Activity>
    ));
}

/** Whether what this device keeps is of these spaces only. */
function useSettledSpaces(spaces: Space[]): boolean {
  const known = spaces.map((s) => `${s.id}${s.home}`).join();
  const [settled, setSettled] = useState('');
  useEffect(() => {
    settleSpaces(spaces)
      .catch(() => {})
      .finally(() => setSettled(known));
  }, [known]);
  return settled === known || !isFirstNew(spaces);
}

function SpaceFrame({ space }: { space: Space }) {
  const client = spaceClient(space);
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    client.restored.then(() => setRestoring(false));
    return onNavigation(() => keepPlace(client));
  }, [client]);
  return (
    <SpaceContext value={client}>
      <QueryClientProvider client={client.queryClient}>
        <IsRestoringProvider value={restoring}>
          <Inside />
        </IsRestoringProvider>
      </QueryClientProvider>
    </SpaceContext>
  );
}

function Inside() {
  const latest = useSession();
  const [pressed, setPressed] = useState(false);
  const shown = useRef(latest);
  if (!pressed) shown.current = latest;
  const session = shown.current;
  const signedOut = session.data?.signedIn === false;
  useEffect(() => {
    if (signedOut) refreshEntrance();
  }, [signedOut]);
  useLiveUpdates();
  const { data } = session;
  const me = signedOut ? null : data?.me;
  const offline = session.isPending && session.isPaused && new Error('You are offline');
  const failure = session.error || offline || (data?.azure === 'ok' && new Error("Can't reach Azure DevOps"));
  return (
    <>
      {data?.azure === 'expired' && <AzureBanner />}
      {me ? (
        <Workspace me={me} />
      ) : (
        <OnlySwitch onPressed={setPressed}>
          {failure && !signedOut && <Failure error={failure} onRetry={session.refetch} />}
        </OnlySwitch>
      )}
    </>
  );
}

type OnlySwitchProps = { onPressed: (pressed: boolean) => void; children: ReactNode };

/** Says why a page did not open, with the way to the one in Azure DevOps when a link led here. */
function Unopened(props: { error: Error; onRetry: () => void }) {
  const { link } = useNavigation();
  return <Failure {...props} link={link} />;
}

/** What stays at hand while a space has nothing else to show. Replacing it during a press would lose the click. */
function OnlySwitch({ onPressed, children }: OnlySwitchProps) {
  const phone = usePhone();
  usePresses(onPressed);
  return (
    <>
      {!phone && (
        <header className="toolbar">
          <SpaceSwitch place="toolbar" />
        </header>
      )}
      <main className="splash">{children}</main>
      {phone && (
        <nav className="tab-bar">
          <SpaceSwitch place="tab-bar" />
        </nav>
      )}
    </>
  );
}

function useSeen(pr: PrDetail | undefined) {
  const { call } = useSpace();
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
  }, [call, id, unread]);
}

function useWaiting(): Record<Section, number> {
  const { id } = useSpace();
  const { repos } = useSpacePrefs();
  const elsewhere =
    useEntrance().data?.spaces.reduce((sum, s) => sum + (s.id === id ? 0 : s.waiting), 0) ?? 0;
  const unread = usePrs('active').data?.prs.filter((p) => p.unread && inRepos(repos, p.repo.id)).length;
  const approvals = useRuns('deployments', repos).data?.runs.filter((r) => r.needsMe).length;
  const total = unread === undefined || approvals === undefined ? undefined : unread + approvals + elsewhere;
  useEffect(() => {
    if (total !== undefined) clearNotifications(total);
  }, [total]);
  return { prs: unread ?? 0, pipelines: approvals ?? 0, board: 0 };
}

function Workspace({ me }: { me: Person }) {
  const { navigate, join } = useSpace().navigation;
  const phone = usePhone();
  const { route, trail, animate, arrived } = useNavigation();
  const [settings, setSettings] = useState(false);
  const [seed, setSeed] = useState<NewPrSeed | null>(null);
  const [runSeed, setRunSeed] = useState<RunSeed | null>(null);
  const [dialog, setDialog] = useState<PrDialog>(null);
  const waiting = useWaiting();

  const teams = useTeams().data;
  const noBoard = route.section === 'board' && route.item === null && teams?.length === 0;
  useEffect(() => {
    if (noBoard) navigate(paths.list, { replace: true, animate: false });
  }, [noBoard]);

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
  useSeen(route.run === null ? pr : undefined);
  const run = useRun(route.run, false).data;
  const besides = arrived && route.pr === null ? run?.pr?.id : undefined;
  useLayoutEffect(() => {
    if (besides) join(besides);
  }, [besides]);
  const ticket = useTicket(route.item, useSpacePrefs().boardTeam).data;
  useCopyLinkKey((ticket ?? run ?? pr)?.url);
  useUndoKeys();
  const close = () => setDialog(null);
  return (
    <>
      {phone ? (
        <Phone {...shell} trail={trail} animate={animate} />
      ) : (
        <Desktop {...shell} trail={trail} arrived={arrived} />
      )}
      {settings && <Settings onClose={() => setSettings(false)} />}
      {seed && <NewPr seed={seed} onClose={() => setSeed(null)} />}
      {runSeed && <NewRun seed={runSeed} onClose={() => setRunSeed(null)} />}
      {pr && dialog === 'edit' && <EditPr pr={pr} onClose={close} />}
      {pr && dialog === 'merge' && <MergeSheet pr={pr} onClose={close} />}
      {pr && dialog === 'review' && (
        <Sheet title="Review" onClose={close}>
          <ReviewForm pr={pr} myVote={myVote(pr, me)} onDone={dismissSheet} />
        </Sheet>
      )}
      <NewsPrompt />
    </>
  );
}

function NotificationPrompt({ pushKey }: { pushKey: string }) {
  const { askedAboutNotifications } = usePrefs();
  const push = useNotifications(pushKey);
  if (askedAboutNotifications || !installed || !push.supported || !push.ready || push.on) return null;
  return (
    <TurnOnNotifications change={push.change} onClose={() => setPrefs({ askedAboutNotifications: true })} />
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

function useSearchOver(id: number) {
  const { navigate } = useSpace().navigation;
  return (text: string) => navigate(paths.search(id, text), { over: true });
}

const compareOf = ({ commit, since, until }: Route): Compare => ({ commit, since, until });

type ListsProps = Omit<ShellProps, 'route' | 'onDialog'> & {
  section: Section;
  route: Route | null;
  covered: boolean;
};

function Lists({ section, route, covered, me, waiting, onSettings, onNew, onRun }: ListsProps) {
  const phone = usePhone();
  return (
    <>
      {!phone && <SectionTabs section={section} waiting={waiting} className="side-tabs" />}
      <PrList
        me={me}
        hidden={section !== 'prs'}
        covered={covered}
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
      {phone && <BoardPane me={me} hidden={section !== 'board'} selected={null} onSettings={onSettings} />}
      {phone && <SectionTabs section={section} waiting={waiting} className="tabs" />}
    </>
  );
}

/** Returns to the screen of the phone that matches what the wide layout showed when the phone was turned. */
function useReturn({ pr, tab }: Route) {
  const { kept, navigation } = useSpace();
  const { navigate } = navigation;
  useLayoutEffect(() => {
    const search = takeKept<OpenSearch | null>(kept, 'search');
    const unasked = takeKept<Unasked | null>(kept, 'unasked');
    if (search && search.pr === pr) {
      navigate(paths.search(search.pr, search.text), { over: true, animate: false });
    } else if (unasked && tab === 'changes' && unasked.file === navigation.snapshot().path) {
      navigate(unasked.list, { replace: true, animate: false });
    }
  }, []);
}

type SideTab = 'changes' | 'commits' | 'pipelines';

function Phone({ trail, animate, ...shell }: ShellProps & { trail: string[]; animate: boolean }) {
  useReturn(shell.route);
  const sideTab = useKeptRef<SideTab>('side-tab', 'changes');
  const { route } = shell;
  sideTab.current = route.run !== null ? 'pipelines' : route.tab === 'commits' ? 'commits' : 'changes';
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
          {level === 0 && (
            <Lists {...shell} section={screens[0]?.section ?? 'prs'} route={null} covered={depth > 0} />
          )}
          {level > 0 && screen && (
            <Screen {...shell} route={screen} here={level === depth} left={level > depth} />
          )}
        </div>
      ))}
    </div>
  );
}

function Screen({ route, here, left, ...shell }: ShellProps & { here: boolean; left: boolean }) {
  if (route.pr !== null && route.run === null) {
    if (route.reading) return <ReadingScreen id={route.pr} reading={route.reading} here={here} />;
    if (route.file === null) return <PrScreen key={route.pr} {...shell} id={route.pr} route={route} />;
    if (left) return <LeavingScreen />;
    return (
      <FileScreen id={route.pr} file={route.file} compare={compareOf(route)} onDialog={shell.onDialog} />
    );
  }
  if (route.item !== null) return <TicketScreen key={route.item} id={route.item} />;
  if (route.run === null) return null;
  if (route.test) {
    const { run, id } = route.test;
    return <TestScreen key={`${run}/${id}`} test={route.test} />;
  }
  if (route.step === null) {
    return <RunScreen key={route.run} id={route.run} here={here} onRun={shell.onRun} />;
  }
  return <LogScreen key={route.step} id={route.run} step={route.step} here={here} />;
}

function TicketScreen({ id }: { id: number }) {
  const query = useTicket(id, useSpacePrefs().boardTeam);
  const ticket = query.data;
  return (
    <>
      <NavBar title={ticket?.title ?? `#${id}`} detail={ticket && `${ticket.type.name} ${id}`}>
        {ticket && <TicketTalkButton ticket={ticket} />}
        {ticket && <TicketMenu ticket={ticket} />}
      </NavBar>
      {query.isError && !ticket && <Unopened error={query.error} onRetry={query.refetch} />}
      {!ticket && !query.isError && <Bones rows={14} />}
      {ticket && (
        <PullRefresh onRefresh={query.refetch}>
          <TicketView ticket={ticket} />
        </PullRefresh>
      )}
    </>
  );
}

type AskedRunDialog = { run: number; dialog: RunDialog };

function useRunDialog(run: RunDetail | undefined) {
  const [asked, setAsked] = useKept<AskedRunDialog | null>('run-dialog', null);
  return {
    ask: (dialog: RunDialog) => run && setAsked({ run: run.id, dialog }),
    shown: run && asked?.run === run.id && (
      <RunDialogs run={run} dialog={asked.dialog} onClose={() => setAsked(null)} />
    ),
  };
}

function RunScreen({ id, here, onRun }: { id: number; here: boolean; onRun: ShellProps['onRun'] }) {
  const query = useRun(id, here);
  const run = query.data;
  const dialog = useRunDialog(run);
  const summary = useRef<HTMLDivElement>(null);
  useKeptPlace(`run/${id}`, summary, run !== undefined);
  return (
    <>
      <NavBar title={run?.pipeline.name ?? `Run ${id}`} detail={run?.number}>
        {run && <FollowRun run={run} />}
        {run && <RunMenu run={run} onDialog={dialog.ask} onRunAgain={onRun} />}
      </NavBar>
      {query.isError && !run && <Unopened error={query.error} onRetry={query.refetch} />}
      {!run && !query.isError && <Bones rows={14} />}
      {run && (
        <>
          <PullRefresh onRefresh={query.refetch}>
            <div className="run-summary" ref={summary}>
              <RunHead run={run} />
              <RunErrors run={run} />
              <FailedTests run={run} watching={here} />
            </div>
            <StageTree run={run} selected={null} />
            <div className="run-summary">
              <RunFacts run={run} />
            </div>
          </PullRefresh>
          <RunActions run={run} className="action-bar" onDialog={dialog.ask} />
          {dialog.shown}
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
      <NavBar title={found?.step.name} detail={found?.stage.name || run?.pipeline.name} />
      {query.isError && !run && <Unopened error={query.error} onRetry={query.refetch} />}
      {!run && !query.isError && <Bones rows={18} />}
      {run && <StepLog run={run} step={step} />}
    </>
  );
}

function TestScreen({ test }: { test: TestId }) {
  const found = useTestFailure(test).data;
  return (
    <>
      <NavBar title={found?.name} detail={found?.suite} />
      <TestLog test={test} />
    </>
  );
}

function LeavingScreen() {
  return <header className="nav-bar" />;
}

type PrScreenProps = Pick<ShellProps, 'route' | 'me' | 'onNew' | 'onDialog'> & { id: number };

function PrScreen({ id, route, me, onNew, onDialog }: PrScreenProps) {
  const { navigate } = useSpace().navigation;
  const searchOver = useSearchOver(id);
  const query = usePr(id);
  const pr = query.data;
  const { tab } = route;
  const shown = compareOf(route);
  const files = useFiles(pr, shown).data?.files.length;
  const conversation = pr ? pr.threads.length : 0;
  const options: { value: Tab; label: ReactNode }[] = [
    { value: 'conversation', label: <TabLabel text="Conversation" count={conversation} /> },
    { value: 'changes', label: <TabLabel text="Changes" count={files} /> },
    { value: 'commits', label: <TabLabel text="Commits" count={pr?.commits.length} /> },
  ];
  return (
    <>
      <NavBar
        title={pr?.title ?? `#${id}`}
        detail={pr && `#${id} ${pr.repo.short}`}
        tabs={
          <Segmented
            label="Section"
            value={tab}
            options={options}
            onChange={(t) => navigate(paths.pr(id, t), { replace: true, animate: false })}
          />
        }
      >
        {pr && <FollowPr pr={pr} />}
        {pr && (
          <PrMenu
            pr={pr}
            onDialog={onDialog}
            onNewFrom={(source, title) => onNew({ repoId: pr.repo.id, source, title, target: pr.target })}
          />
        )}
      </NavBar>
      {query.isError && !pr && <Unopened error={query.error} onRetry={query.refetch} />}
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
              <FileList pr={pr} compare={shown} selected={null} onSearch={() => searchOver('')} />
            </PullRefresh>
          </div>
          <div className="tab-panel" hidden={tab !== 'commits'}>
            <PullRefresh onRefresh={query.refetch}>
              <CommitList pr={pr} selected={shown.commit} />
            </PullRefresh>
          </div>
        </div>
      )}
      {pr?.status === 'active' && <PrActions pr={pr} me={me} className="action-bar" onDialog={onDialog} />}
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

type ActionsProps = { pr: PrDetail; me: Person; className: string; onDialog: (d: PrDialog) => void };

function PrActions({ pr, me, className, onDialog }: ActionsProps) {
  const button = usePhone() ? 'button big' : 'button';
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
      className={`${button} ${mergeFirst && drafts === 0 ? '' : 'primary'}`}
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
          className={`${button} primary`}
          onClick={() => act('PATCH', '', { isDraft: false })}
        >
          Publish
        </button>
      )
    : pr.canMerge && (
        <button
          key="merge"
          type="button"
          className={`${button} ${mergeFirst && drafts === 0 ? 'primary' : ''}`}
          onClick={() => onDialog('merge')}
        >
          {pr.autoComplete ? 'Auto-complete on' : 'Merge'}
        </button>
      );
  if (!review && !merge) return null;
  return <footer className={className}>{mergeFirst ? [review, merge] : [merge, review]}</footer>;
}

type FileScreenProps = { id: number; file: string; compare: Compare; onDialog: (d: PrDialog) => void };

function FileScreen({ id, file, compare, onDialog }: FileScreenProps) {
  const searchOver = useSearchOver(id);
  const pr = usePr(id).data;
  const set = useFiles(pr, compare);
  const drafts = useDrafts(id).data?.length ?? 0;
  if (!pr || !set.data) {
    return (
      <>
        <LeavingScreen />
        {set.isError ? <Unopened error={set.error} onRetry={set.refetch} /> : <Bones rows={16} />}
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
      onSearch={searchOver}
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

function ReadingScreen({ id, reading, here }: { id: number; reading: Reading; here: boolean }) {
  const searchOver = useSearchOver(id);
  const query = usePr(id);
  const pr = query.data;
  if (!pr) {
    return (
      <>
        <LeavingScreen />
        {query.isError ? <Unopened error={query.error} onRetry={query.refetch} /> : <Bones rows={16} />}
      </>
    );
  }
  if (reading.path === null) return <SearchScreen pr={pr} text={reading.text} here={here} />;
  return <CodeScreen pr={pr} path={reading.path} reading={reading} onSearch={searchOver} />;
}

const COLUMNS = {
  listWidth: { least: 270, most: 560 },
  filesWidth: { least: 270, most: 560 },
  talkAsked: { least: LEAST_TALK, most: Number.POSITIVE_INFINITY },
};
const USUAL_TALK = 640;
const LEAST_DIFF = 480;

/** `side` is where the column is of what its edge is dragged into, and `roomNow` how wide it can be there. */
function useResize(
  name: keyof typeof COLUMNS,
  side: TalkSide = 'left',
  roomNow = () => Number.POSITIVE_INFINITY,
) {
  const { least, most } = COLUMNS[name];
  const grows = side === 'left' ? 1 : -1;
  const prefs = usePrefs();
  const [asked, setAsked] = useState(prefs[name]);
  const latest = useRef(asked);
  const width = Math.max(least, asked ?? USUAL_TALK);
  const hold = (column: HTMLElement) => {
    const share = scaled(1);
    const shown = column.getBoundingClientRect().width / share;
    const before = latest.current;
    const initial = Math.min(width, shown);
    const widest = Math.min(most, roomNow());
    return {
      moved: (by: number) => {
        if (by === 0 && latest.current === before) return;
        latest.current = Math.max(least, Math.min(widest, initial + (grows * by) / share));
        setAsked(latest.current);
      },
      ended: () => {
        if (latest.current !== before) setPrefs({ [name]: latest.current });
      },
    };
  };
  return {
    width: `calc(${rem(width)} + var(--left))`,
    isDragged: asked !== null,
    handle: <Edge onHold={hold} />,
  };
}

const WIDEST_TICKET = 1270;
const LEAST_BOARD = 300;

/** The width that is asked for. The stylesheet leaves the board its own, so less of it can be there. */
function useTicketWidth() {
  const { ticketWidth } = usePrefs();
  const [width, setWidth] = useState(ticketWidth);
  const latest = useRef(ticketWidth);
  const narrower = useRef<number | null>(null);
  const pane = useRef<HTMLElement>(null);
  const keep = useRef(() => {});
  const widthNow = () => (pane.current?.getBoundingClientRect().width ?? 0) / scaled(1);
  useLayoutEffect(() => keep.current(), [width]);

  const change = (to: number | null) => {
    latest.current = to;
    setWidth(to);
  };
  const hold = () => {
    if (!pane.current) return null;
    const initial = widthNow();
    const share = scaled(1);
    keep.current = keepShown(pane.current);
    return {
      moved: (by: number) => {
        if (by === 0 && latest.current === ticketWidth) return;
        change(Math.min(WIDEST_TICKET, initial - by / share));
      },
      ended: () => {
        keep.current = () => {};
        if (latest.current === ticketWidth) return;
        latest.current = widthNow();
        setPrefs({ ticketWidth: latest.current });
      },
    };
  };
  const toggle = () => {
    if (!pane.current) return;
    keep.current = keepShown(pane.current);
    const room = (pane.current.parentElement?.getBoundingClientRect().width ?? 0) / scaled(1);
    const isWidest = widthNow() >= Math.min(WIDEST_TICKET, room - LEAST_BOARD) - 1;
    if (!isWidest) narrower.current = latest.current;
    const to = isWidest ? narrower.current : WIDEST_TICKET;
    change(to);
    setPrefs({ ticketWidth: to });
  };
  return {
    pane,
    style: width === null ? undefined : ({ '--asked': rem(width) } as CSSProperties),
    handle: <Edge onHold={hold} onDoubleClick={toggle} />,
  };
}

/**
 * The route of the changes that are on screen: next to the conversation they stay when the address is only that of
 * the pull request.
 */
function useChanges(pr: PrDetail | undefined, route: Route, talking: boolean): Route {
  const { beside } = useNavigation();
  const stays = talking && route.tab !== 'changes' && route.run === null;
  const left = useMemo(() => (stays && beside ? parsePath(beside) : null), [stays, beside]);
  const compare = compareOf(left ?? route);
  const { data, isPlaceholderData } = useFiles(pr, compare);
  const { shown } = useShownFiles(pr, data?.files, left?.file);
  const { commit, since, until } = compare;
  const isThere = data?.files.some((f) => f.path === left?.file);
  const file = isPlaceholderData ? null : ((isThere ? left?.file : shown[0]?.path) ?? null);
  return useMemo(
    () => (stays ? { ...route, tab: 'changes', commit, since, until, file } : route),
    [stays, route, commit, since, until, file],
  );
}

function useFileKeys(pr: PrDetail | undefined, route: Route) {
  const set = useFiles(pr, compareOf(route)).data;
  const { shown } = useShownFiles(pr, set?.files, route.file);
  const { navigate, snapshot } = useSpace().navigation;
  const setViewed = useSetViewed(pr?.id ?? 0);
  useEffect(() => {
    if (!pr || !set || route.reading || route.run !== null) return;
    const onKey = (e: KeyboardEvent) => {
      const command = pressed(e);
      if (command !== 'nextFile' && command !== 'previousFile' && command !== 'viewed') return;
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      const at = shown.findIndex((f) => f.path === route.file);
      const go = (i: number) => {
        const next = shown[i];
        if (next)
          navigate(paths.file(pr.id, next.path, compareOf(route)), {
            replace: snapshot().route.file !== null,
          });
      };
      if (command === 'nextFile') go(at + 1);
      else if (command === 'previousFile' && at > 0) go(at - 1);
      else if (command === 'viewed' && shown[at]) setViewed([shown[at]], !shown[at].viewed);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pr, set, shown, route, setViewed]);
}

type OpenSearch = { pr: number; text: string };

function useCodeSearch(route: Route) {
  const { navigate } = useSpace().navigation;
  const { pr, reading } = route;
  const [text, setText] = useState<string | null>(null);
  const open = useKeptRef<OpenSearch | null>('search', null);
  open.current = pr !== null && text !== null && !reading ? { pr, text } : null;
  const asked = reading && reading.path === null ? reading.text : null;
  useEffect(() => setText(null), [pr]);
  useEffect(() => {
    if (pr === null || asked === null) return;
    setText(asked);
    navigate(paths.changes(pr), { replace: true });
  }, [pr, asked]);
  useEffect(() => {
    if (pr === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (pressed(e) !== 'searchCode') return;
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      e.preventDefault();
      setText((now) => now ?? '');
      document.querySelector<HTMLInputElement>('.search-panel input')?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pr]);
  return { text, setText };
}

function Desktop({ trail, arrived, ...shell }: ShellProps & { trail: string[]; arrived: boolean }) {
  const space = useSpace();
  const { route, me, onSettings, onNew, onRun, onDialog } = shell;
  const under = beneath(route, trail);
  const search = useCodeSearch(route);
  useMinuteTick();
  const bar = useRef<HTMLElement>(null);
  const roomy = useRoomy(bar);
  const { listOpen, talkSide } = usePrefs();
  const [peek, setPeek] = useState(false);
  const list = useResize('listWidth');
  const side = useResize('filesWidth');
  const prQuery = usePr(route.pr);
  const runQuery = useRun(under.run);
  const pr = prQuery.data;
  const run = runQuery.data;
  const onBoard = route.section === 'board';
  const ticketQuery = useTicket(route.item, useSpacePrefs().boardTeam);
  const query = onBoard ? ticketQuery : route.pr === null ? runQuery : prQuery;
  const runDialog = useRunDialog(run);
  const lists = useRef<Section>('prs');
  const isPlacing = arrived && route.pr === null && route.run !== null && runQuery.isPending;
  if (!onBoard && !isPlacing) lists.current = route.section;
  const opened = route.pr ?? route.run ?? route.item;
  const filter = useRepoFilter();
  const refreshed = usePrs('active').data?.refreshedAt;
  const [fetching, setFetching] = useState(false);
  const showList = opened === null || (roomy ? listOpen : peek);
  const [main, setMain] = useState<HTMLElement | null>(null);
  const [files, setFiles] = useState<HTMLElement | null>(null);
  const talk = useResize(
    'talkAsked',
    talkSide,
    () => ((main?.clientWidth ?? 0) - (files?.offsetWidth ?? 0)) / scaled(1) - LEAST_DIFF,
  );
  const isWide = useBeside(main, files);
  const widened = useRef<number | null>(null);
  if (isWide) widened.current = route.pr;
  const wasWide = widened.current !== null && widened.current === route.pr;
  const changes = useChanges(pr, under, wasWide);
  const noChanges = useFiles(pr, compareOf(changes)).data?.files.length === 0;
  const onWork = isWide
    ? !noChanges || under.run !== null || route.reading !== null
    : under.tab === 'changes' || under.run !== null || route.reading !== null;
  const onTalk = isWide || !onWork;
  const besides = isWide && onWork;
  const talkFirst = besides && talkSide === 'left';
  const chosen = isWide ? changes : under;
  useFileKeys(pr, route.reading ? route : chosen);
  useEffect(() => setPeek(false), [opened]);

  const fetchNow = async () => {
    setFetching(true);
    await refreshLists(space);
    if (opened !== null) await query.refetch();
    if (route.pr !== null && under.run !== null) await runQuery.refetch();
    setFetching(false);
  };
  const toggleList = () => (roomy ? setPrefs({ listOpen: !listOpen }) : setPeek(!peek));
  const ListIcon = showList ? SidebarExpandIcon : SidebarCollapseIcon;
  const current = pr ? { name: pr.source, tag: false } : run?.ref;

  const filesPart = (
    <div key="files" className="column" ref={setFiles} style={{ width: side.width }}>
      {route.pr === null ? (
        run && <StagesPane run={run} route={route} onDialog={runDialog.ask} />
      ) : pr ? (
        <Sidebar
          pr={pr}
          me={me}
          route={chosen}
          isWide={isWide}
          run={run}
          covered={search.text !== null}
          onDialog={onDialog}
          onRunDialog={runDialog.ask}
          onSearch={() => search.setText('')}
        />
      ) : (
        <Loading query={prQuery} />
      )}
      {pr && search.text !== null && (
        <SearchPanel
          pr={pr}
          text={search.text}
          onText={search.setText}
          onClose={() => search.setText(null)}
          reading={route.reading}
        />
      )}
      {side.handle}
    </div>
  );
  const workPart = (onWork || wasWide) && (
    <div
      key="work"
      className="work"
      data-covered={!onWork || undefined}
      data-reading={route.reading !== null || undefined}
      onPointerDown={() => setPeek(false)}
    >
      {under.run === null ? (
        pr && (
          <ChangesPane pr={pr} route={changes} covered={route.reading !== null} onSearch={search.setText} />
        )
      ) : run ? (
        <RunPane key={run.id} run={run} route={under} onDialog={runDialog.ask} onRun={onRun} />
      ) : (
        <Loading query={runQuery} />
      )}
      {pr && route.reading?.path && (
        <CodePane pr={pr} path={route.reading.path} reading={route.reading} onSearch={search.setText} />
      )}
    </div>
  );
  const talkPart = pr && (onTalk || wasWide || (under.tab !== 'changes' && under.run === null)) && (
    <section
      key={`talk${pr.id}`}
      className="talk"
      aria-label="Conversation"
      data-covered={!onTalk || undefined}
      style={
        {
          '--asked': talk.width,
          '--least-diff': rem(talk.isDragged ? LEAST_DIFF : USUAL_DIFF),
        } as CSSProperties
      }
      onPointerDown={() => setPeek(false)}
    >
      {besides && talk.handle}
      <TalkPane
        pr={pr}
        thread={route.thread}
        isShown={onTalk}
        isWide={isWide}
        onDialog={onDialog}
        onNew={onNew}
      />
    </section>
  );

  return (
    <div className="desktop">
      <header className="toolbar" ref={bar}>
        <div className="toolbar-end">
          <SpaceSwitch place="toolbar" />
          <button
            type="button"
            className="toolbar-button"
            aria-label={showList ? 'Hide list' : 'Show list'}
            disabled={opened === null || onBoard}
            onClick={toggleList}
          >
            <ListIcon />
          </button>
          {onBoard ? (
            <BoardMenu className="toolbar-button pick" />
          ) : (
            <Menu title="Repositories" items={filter.items} className="toolbar-button pick">
              <RepoIcon />
              <span className="ellipsis">{filter.label}</span>
              <ChevronDownIcon size={12} />
            </Menu>
          )}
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
        <BoardPane
          me={me}
          hidden={!onBoard}
          selected={route.item}
          tabs={
            <div style={{ width: list.width }}>
              <SectionTabs section={route.section} waiting={shell.waiting} className="side-tabs" />
            </div>
          }
          onSettings={onSettings}
        />
        {route.item !== null && <TicketPane key={route.item} query={ticketQuery} />}
        {showList && !onBoard && (
          <div
            className={`column lists ${opened !== null && !roomy ? 'over' : ''}`}
            style={{ width: opened === null && !roomy ? '100%' : list.width }}
          >
            <Lists {...shell} section={lists.current} covered={false} />
            {(opened !== null || roomy) && list.handle}
          </div>
        )}
        {opened !== null && !onBoard && !pr && !run && <Loading query={query} />}
        {!onBoard && (pr || run) && (
          <main
            className="main parts"
            ref={setMain}
            data-beside={besides ? talkSide : undefined}
            style={{ '--files': side.width } as CSSProperties}
          >
            <KeepShown root={main} order={talkFirst ? 'talk' : 'files'}>
              {talkFirst ? [talkPart, filesPart, workPart] : [filesPart, workPart, talkPart]}
            </KeepShown>
          </main>
        )}
        {runDialog.shown}
        {opened === null && !onBoard && roomy && <main className="main blank" />}
      </div>
    </div>
  );
}

function TicketPane({ query }: { query: ReturnType<typeof useTicket> }) {
  const { navigate } = useSpace().navigation;
  const ticket = query.data;
  const { pane, style, handle } = useTicketWidth();
  return (
    <main className="main ticket-pane" ref={pane} style={style}>
      {handle}
      <header className="ticket-head">
        {ticket && (
          <>
            <TypeIcon type={ticket.type} />
            {ticket.type.name} {ticket.id}
          </>
        )}
        <div className="ticket-tools">
          {ticket && <TicketTalkButton ticket={ticket} />}
          {ticket && <TicketMenu ticket={ticket} />}
          <button
            type="button"
            className="icon-button"
            aria-label="Close"
            onClick={() => navigate(paths.board)}
          >
            <XIcon />
          </button>
        </div>
      </header>
      {query.isError && !ticket && <Unopened error={query.error} onRetry={query.refetch} />}
      {!ticket && !query.isError && <Bones rows={14} />}
      {ticket && (
        <div className="scroll">
          <TicketView ticket={ticket} />
        </div>
      )}
    </main>
  );
}

type LoadingProps = { query: { error: Error | null; refetch: () => unknown } };

function Loading({ query }: LoadingProps) {
  return query.error ? <Unopened error={query.error} onRetry={query.refetch} /> : <Bones rows={14} />;
}

type StagesPaneProps = { run: RunDetail; route: Route; onDialog: (d: RunDialog) => void };

function StagesPane({ run, route, onDialog }: StagesPaneProps) {
  const { navigate } = useSpace().navigation;
  return (
    <section className="pane" aria-label="Stages">
      <button
        type="button"
        className="conversation-row"
        aria-current={(route.step === null && route.test === null) || undefined}
        onClick={() => navigate(paths.run(run.id))}
      >
        <RunIcon state={run.state} />
        <span className="ellipsis">{run.pipeline.name}</span>
        <span className="ellipsis tone-muted">{run.number}</span>
      </button>
      <div className="scroll">
        <StageTree run={run} selected={route.step} />
      </div>
      <RunActions run={run} className="side-foot side-pair" onDialog={onDialog} />
    </section>
  );
}

type RunPaneProps = StagesPaneProps & { onRun: ShellProps['onRun'] };

function RunPane({ run, route: { step, test }, onDialog, onRun }: RunPaneProps) {
  const summary = useRef<HTMLDivElement>(null);
  useKeptPlace(`run/${run.id}`, summary, test === null && step === null);
  if (test) {
    return (
      <>
        <header className="diff-head">
          <TestTitle test={test} />
        </header>
        <TestLog key={`${test.run}/${test.id}`} test={test} />
      </>
    );
  }
  if (step) {
    return (
      <>
        <header className="diff-head">
          <StepTitle run={run} step={step} />
        </header>
        <StepLog key={step} run={run} step={step} />
      </>
    );
  }
  return (
    <div className="scroll">
      <div className="main-menu">
        <FollowRun run={run} />
        <RunMenu run={run} onDialog={onDialog} onRunAgain={onRun} />
      </div>
      <div className="run-summary" ref={summary}>
        <RunHead run={run} />
        <RunErrors run={run} />
        <FailedTests run={run} />
        <RunFacts run={run} />
      </div>
    </div>
  );
}

type SidebarProps = Pick<ShellProps, 'route' | 'me' | 'onDialog'> & {
  pr: PrDetail;
  run: RunDetail | undefined;
  isWide: boolean;
  covered: boolean;
  onRunDialog: (d: RunDialog) => void;
  onSearch: () => void;
};

function Sidebar({ pr, me, route, run, isWide, covered, onDialog, onRunDialog, onSearch }: SidebarProps) {
  const { navigate } = useSpace().navigation;
  const act = usePrAction(pr.id);
  const compare = compareOf(route);
  const files = useFiles(pr, compare).data?.files.length;
  const drafts = useDrafts(pr.id).data?.length ?? 0;
  const [tab, setTab] = useKept<SideTab>('side-tab', 'changes');
  const shown = useRef(`${route.commit} ${pr.id}`);
  useEffect(() => {
    const next = `${route.commit} ${pr.id}`;
    if (shown.current !== next) setTab('changes');
    shown.current = next;
  }, [route.commit, pr.id]);
  useLayoutEffect(() => {
    if (route.run !== null) setTab('pipelines');
  }, [route.run, pr.id]);
  const mine = pr.group === 'mine';
  const talking = route.tab === 'conversation' && route.run === null;
  const onRun = tab === 'pipelines' && run !== undefined;
  const low = useLow();
  return (
    <section className="pane" aria-label="Files" inert={covered}>
      <div className="side-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'changes'} onClick={() => setTab('changes')}>
          <TabLabel text="Changes" count={files} />
        </button>
        <button type="button" role="tab" aria-selected={tab === 'commits'} onClick={() => setTab('commits')}>
          <TabLabel text="Commits" count={pr.commits.length} />
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pipelines'}
          onClick={() => setTab('pipelines')}
        >
          Pipelines
        </button>
      </div>
      {!isWide && (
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
      )}
      <div className="scroll">
        {tab === 'changes' && (
          <FileList pr={pr} compare={compare} selected={route.file} onSearch={onSearch} />
        )}
        {tab === 'commits' && <CommitList pr={pr} selected={route.commit} />}
        {tab === 'pipelines' && <PrRuns pr={pr.id} run={run} route={route} />}
      </div>
      {onRun && <RunActions run={run} className="side-foot side-pair" onDialog={onRunDialog} />}
      {!onRun && pr.status === 'active' && low && (
        <PrActions pr={pr} me={me} className="side-foot side-pair" onDialog={onDialog} />
      )}
      {!onRun && pr.status === 'active' && !low && (pr.canEdit || pr.canMerge) && (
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

type TalkProps = Pick<ShellProps, 'onDialog' | 'onNew'> & {
  pr: PrDetail;
  thread: number | null;
  isShown: boolean;
  isWide: boolean;
};

function TalkPane({ pr, thread, isShown, isWide, onDialog, onNew }: TalkProps) {
  useSeen(isShown ? pr : undefined);
  return (
    <div className="scroll">
      <div className="main-menu">
        <FollowPr pr={pr} />
        <PrMenu
          pr={pr}
          onDialog={onDialog}
          onNewFrom={(source, title) => onNew({ repoId: pr.repo.id, source, title, target: pr.target })}
        />
      </div>
      <Conversation pr={pr} focus={thread} isWide={isWide} />
    </div>
  );
}

type ChangesProps = Pick<ShellProps, 'route'> & {
  pr: PrDetail;
  covered: boolean;
  onSearch: (text: string) => void;
};

/** A file that was opened because there is room for it next to the list. */
type Unasked = { file: string; list: string };

function ChangesPane({ pr, route, covered, onSearch }: ChangesProps) {
  const { navigation } = useSpace();
  const compare = compareOf(route);
  const set = useFiles(pr, compare);
  const first = useShownFiles(pr, set.data?.files).shown[0]?.path;
  const unasked = useKeptRef<Unasked | null>('unasked', null);
  useEffect(() => {
    if (!covered && route.tab === 'changes' && !route.file && first && !set.isPlaceholderData) {
      navigation.navigate(paths.file(pr.id, first, compare), { replace: true });
      unasked.current = { file: navigation.snapshot().path, list: paths.changes(pr.id, compare) };
    }
  });
  if (route.tab !== 'changes') return null;
  if (set.isError && !set.data) return <Unopened error={set.error} onRetry={set.refetch} />;
  if (!set.data) return <Bones rows={16} />;
  const file = set.data.files.find((f) => f.path === route.file);
  if (!file) {
    return set.isPlaceholderData || !route.file ? (
      <Bones rows={16} />
    ) : (
      <p className="empty">This file is no longer part of the pull request</p>
    );
  }
  return (
    <DiffPane
      pr={pr}
      set={set.data}
      file={file}
      onSearch={onSearch}
      onTouch={() => {
        unasked.current = null;
      }}
    />
  );
}
