import { ChevronDownIcon, GearIcon, IterationsIcon, ProjectIcon, SyncIcon } from '@primer/octicons-react';
import {
  Fragment,
  memo,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { matches } from '../../../shared/search';
import type { Board, BoardColumn, Card, CardGroup, Person, Sprint, Team } from '../../../shared/types';
import { boardQuery, useBoard, useTeams } from '../api';
import { refreshLists, Search } from '../ListFrame';
import { usePrefs, useSpacePrefs } from '../prefs';
import { paths } from '../router';
import { safeInsets } from '../size';
import { useSpace } from '../space';
import { useFocusKept } from '../steady';
import { useKept, useKeptPlace, useKeptRef } from '../turning';
import { Avatar, Bones, Failure, Segmented } from '../ui/bits';
import { usePhone, useSettled, useTabInView } from '../ui/hooks';
import { Link } from '../ui/Link';
import { Menu, type MenuItem } from '../ui/Menu';
import { PullRefresh } from '../ui/PullRefresh';
import { toast } from '../ui/Toast';
import { BoardFilterMenu } from './BoardFilter';
import { TypeIcon } from './bits';
import { type Carried, useCarry } from './carry';
import { askFor, chosenOn, cleared, countOn, fits, isMineOnly } from './filter';
import { withSteps } from './further';
import { firstOf, KeepAcross } from './KeepAcross';
import { KeepPlace } from './KeepPlace';
import { useMoved } from './moves';
import { accepts, indexIn, inGroup, isBare, thinIn, withEveryGroup } from './places';
import { useNamesAcross } from './widths';

const PLACE = 'board-column';
const STILL_MS = 120;
const TYPING_MS = 400;
const SPRINT_LINE = 18;

const cardsOf = (column: BoardColumn) => column.groups.flatMap((g) => g.cards);

export function useChosenBoard(enabled: boolean) {
  const { call, queryClient, further } = useSpace();
  const saved = useSpacePrefs();
  const { boardTeam, boardLevel, boardSprints } = saved;
  const teams = useTeams().data ?? [];
  const wanted = teams.find((t) => t.id === boardTeam) ?? teams[0];
  const choice = boardSprints[wanted?.id ?? ''] ?? '';
  const at = { team: boardTeam, level: boardLevel, sprint: choice };
  const { text, loaded } = useSyncExternalStore(further.subscribe, further.get);
  const [loading, setLoading] = useState('');
  const usual = queryClient.getQueryData<Board>(boardQuery(call, at).queryKey);
  const isCut = usual?.columns.some((c) => c.more) ?? false;
  const filter = usual && isCut ? askFor(usual, saved, text) : '';
  const view = JSON.stringify([at, filter]);
  const steps = (isCut && loaded[view]) || {};
  const query = useBoard(at, withSteps(filter, steps), usual, enabled && teams.length > 0);
  const board = query.data ?? usual;
  const team = teams.find((t) => t.id === board?.team) ?? wanted;
  const sprint = board?.sprints.find((s) => (choice === 'current' ? s.when : s.id) === choice);

  const loadMore = async (column: string) => {
    const mine = `${view} ${column}`;
    const next = { ...steps, [column]: (steps[column] ?? 0) + 1 };
    setLoading(mine);
    try {
      await queryClient.fetchQuery(boardQuery(call, at, withSteps(filter, next)));
      further.load(view, next);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoading((now) => (now === mine ? '' : now));
  };
  return {
    ...{ teams, team, query, board, usual, choice, sprint, loadMore },
    loading: loading.startsWith(`${view} `) ? loading.slice(view.length + 1) : null,
    isAnswered: query.data !== undefined && !query.isPlaceholderData,
    isWaiting: query.isPlaceholderData && !usual,
  };
}

export function BoardMenu({ className }: { className: string }) {
  const { prefs } = useSpace();
  const phone = usePhone();
  const { teams, team, board } = useChosenBoard(true);
  const levels = board?.levels ?? [];
  const level = board?.level;
  const label = levels.length > 1 ? `${team?.name} · ${level}` : (team?.name ?? 'Board');
  if (teams.length < 2 && levels.length < 2) {
    return (
      <span className={className}>
        <ProjectIcon />
        <span className="ellipsis">{label}</span>
      </span>
    );
  }
  const items: MenuItem[] = [
    ...(teams.length > 1
      ? teams.map((t) => ({
          label: t.name,
          checked: t.id === team?.id,
          onSelect: () => prefs.set({ boardTeam: t.id }),
        }))
      : []),
    ...(teams.length > 1 && levels.length > 1 ? (['divider'] as const) : []),
    ...(levels.length > 1
      ? levels.map((l) => ({
          label: l,
          checked: l === level,
          onSelect: () => prefs.set({ boardLevel: l }),
        }))
      : []),
  ];
  return (
    <Menu title="Choose a board" items={items} className={className}>
      <ProjectIcon />
      <span className="ellipsis">{label}</span>
      <ChevronDownIcon size={phone ? 16 : 12} />
    </Menu>
  );
}

function onTwoLines(name: string) {
  if (name.length <= SPRINT_LINE) return name;
  const breaks = [...name.matchAll(/ /g)].map(({ index }) => index).reverse();
  const longest = (at: number) => Math.max(at, name.length - at - 1);
  const best = breaks.sort((a, b) => longest(a) - longest(b))[0];
  if (best === undefined || longest(best) > SPRINT_LINE) return name;
  return `${name.slice(0, best)}\n${name.slice(best + 1)}`;
}

type SprintProps = { team: Team; sprints: Sprint[]; choice: string; sprint: Sprint | undefined };

function SprintMenu({ team, sprints, choice, sprint }: SprintProps) {
  const phone = usePhone();
  const { prefs } = useSpace();
  const { boardSprints } = useSpacePrefs();
  const item = (label: string, to: string): MenuItem => ({
    label,
    checked: to === (sprint ? choice : ''),
    onSelect: () => prefs.set({ boardSprints: { ...boardSprints, [team.id]: to } }),
  });
  const current = sprints.find((s) => s.when === 'current');
  const named = (list: Sprint[]): MenuItem[] =>
    list.length > 0 ? ['divider', ...list.map((s) => item(s.name, s.id))] : [];
  const items = [
    item('All sprints', ''),
    ...(current ? [item(`Current · ${current.name}`, 'current')] : []),
    ...named(sprints.filter((s) => s.when === 'future' || (s === current && choice === s.id))),
    ...named(sprints.filter((s) => s.when === 'past')),
  ];
  return (
    <Menu title="Choose a sprint" items={items} className={sprint ? 'sprint-pick on' : 'sprint-pick'}>
      {phone && sprint ? (
        <span>{onTwoLines(sprint.name)}</span>
      ) : (
        <>
          <IterationsIcon />
          {!phone && <span className="ellipsis">{sprint?.name ?? 'All sprints'}</span>}
          <ChevronDownIcon size={12} />
        </>
      )}
    </Menu>
  );
}

type Props = {
  me: Person;
  hidden: boolean;
  selected: number | null;
  tabs?: ReactNode;
  onSettings: () => void;
};

export function BoardPane({ me, hidden, selected, tabs, onSettings }: Props) {
  const phone = usePhone();
  const { prefs, further } = useSpace();
  const saved = useSpacePrefs();
  const chosenBoard = useChosenBoard(!hidden);
  const { query, usual, team, choice, sprint, isWaiting: waiting } = chosenBoard;
  const [text, setText] = useKept('board/text', '');
  const typed = text.trim();
  const settled = useSettled(typed, TYPING_MS);
  useEffect(() => further.search(settled), [further, settled]);
  const { text: asked } = useSyncExternalStore(further.subscribe, further.get);
  const isAnswered = chosenBoard.isAnswered && asked === typed;
  const board = useMoved(chosenBoard.board);
  const { boardMine, boardPeople, boardTypes, boardTags } = saved;
  const chosen = useMemo(
    () => chosenOn(board, { boardMine, boardPeople, boardTypes, boardTags }, me),
    [board, boardMine, boardPeople, boardTypes, boardTags, me],
  );
  const isNarrowed = countOn(chosen) > 0;
  const mineOnly = isMineOnly(chosen, me);
  const filter = JSON.stringify([chosen, typed]);
  const columns = useMemo(
    () =>
      (board?.columns ?? []).map((column) => ({
        ...column,
        groups: column.groups
          .map((g) => ({
            ...g,
            cards: g.cards.filter(
              (c) => fits(c, chosen) && matches(typed, `#${c.id}`, c.title, c.type.name, c.assignee?.name),
            ),
          }))
          .filter((g) => g.cards.length > 0),
        more: (isAnswered ? column : usual?.columns.find((c) => c.id === column.id))?.more ?? false,
      })),
    [board, chosen, typed, isAnswered, usual],
  );
  const sprints = team && board && board.sprints.length > 0 && (
    <SprintMenu team={team} sprints={board.sprints} choice={choice} sprint={sprint} />
  );
  const tools = (
    <>
      <Search name="Board" text={text} onText={setText} />
      <BoardFilterMenu board={board} chosen={chosen} me={me} />
      <Segmented
        label="Tickets"
        value={mineOnly ? 'mine' : chosen.people.length === 0 ? 'all' : undefined}
        options={[
          { value: 'all', label: 'All' },
          { value: 'mine', label: 'Mine' },
        ]}
        onChange={(v) => prefs.set({ boardMine: v === 'mine', boardPeople: [] })}
      />
    </>
  );
  return (
    <section className="pane board" aria-label="Board" hidden={hidden}>
      {phone ? (
        <>
          <header className="nav-bar">
            <BoardMenu className="nav-title" />
            {sprints}
            <button type="button" className="icon-button" aria-label="Settings" onClick={onSettings}>
              <GearIcon size={20} />
            </button>
          </header>
          <div className="nav-tools board-tools">{tools}</div>
        </>
      ) : (
        <div className="board-head">
          {tabs}
          <div className="board-tools">
            {sprints}
            {tools}
          </div>
        </div>
      )}
      {query.isError && !board && <Failure error={query.error} onRetry={query.refetch} />}
      {(waiting || (!board && !query.isError)) && <Bones rows={12} />}
      {board && !waiting && (
        <Columns
          key={`${board.team}/${board.level}/${sprint?.id}`}
          board={board}
          columns={columns}
          filter={filter}
          filtered={Boolean(sprint) || isNarrowed || typed !== ''}
          narrowed={isNarrowed}
          selected={selected}
          answered={isAnswered}
          searching={!isAnswered && !query.isError}
          loading={chosenBoard.loading}
          onMore={chosenBoard.loadMore}
        />
      )}
    </section>
  );
}

/** The middle of what a strip shows next to the corners and the camera, from its left edge. */
const middleOf = (el: HTMLElement) => {
  const { left, right } = safeInsets();
  return (left + el.clientWidth - right) / 2;
};
const countOf = (column: BoardColumn) => `${cardsOf(column).length}${column.more ? '+' : ''}`;

type ColumnsProps = {
  board: Board;
  columns: BoardColumn[];
  filter: string;
  filtered: boolean;
  narrowed: boolean;
  selected: number | null;
  answered: boolean;
  searching: boolean;
  loading: string | null;
  onMore: (column: string) => void;
};

function Columns(props: ColumnsProps) {
  const { board, columns: current, filter, filtered, narrowed, selected } = props;
  const { answered, searching, loading, onMore } = props;
  const space = useSpace();
  const { session } = space.storage;
  const phone = usePhone();
  const { list: track, onFocus } = useFocusKept('.card');
  const names = useRef<HTMLDivElement>(null);
  const heading = useRef(false);
  const still = useRef(0);
  const byHand = useRef(false);
  const [at, setAt] = useState(() => {
    const known = current.findIndex((c) => c.id === session.get(PLACE));
    return Math.max(0, known);
  });

  const turnedAt = useKeptRef<string | null>('board/column', null);
  const place = useRef(at);
  place.current = at;

  const columnAt = (i: number) => track.current?.children[i] as HTMLElement | undefined;
  const go = (i: number, behavior: ScrollBehavior) => {
    const el = track.current;
    const column = columnAt(i);
    if (!el || !column) return;
    heading.current = behavior === 'smooth';
    place.current = i;
    settle();
    el.scrollTo({ left: column.offsetLeft + column.offsetWidth / 2 - middleOf(el), behavior });
    setAt(i);
  };
  const settle = () => {
    window.clearTimeout(still.current);
    still.current = window.setTimeout(() => {
      heading.current = false;
      follow();
    }, STILL_MS);
  };
  const follow = () => {
    const el = track.current;
    if (!phone || !el || el.clientWidth === 0 || heading.current) return;
    const middle = el.scrollLeft + middleOf(el);
    const gaps = [...el.children].map((c) => {
      const { offsetLeft, offsetWidth } = c as HTMLElement;
      return Math.abs(offsetLeft + offsetWidth / 2 - middle);
    });
    setAt(gaps.indexOf(Math.min(...gaps)));
  };

  useLayoutEffect(() => {
    const el = track.current;
    if (!phone || !el) return;
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width || el.clientWidth === 0) return;
      width = el.clientWidth;
      go(place.current, 'instant');
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(still.current);
    };
  }, [phone]);

  const thins = usePrefs().thinColumns && !phone;
  const { carried, columns, overNames } = useCarry({
    track,
    names,
    columns: current,
    at,
    phone,
    thins,
    enabled: board.canMove,
    go,
    onDrop: (ticket, to) => space.moves.moveTicket(board, ticket, to),
  });
  const lifted = carried !== null;
  const shown = useMemo(
    () => (lifted ? columns.map((c) => withEveryGroup(c, board.lanes)) : current),
    [lifted, lifted || current],
  );
  const thin = thins ? thinIn(columns, carried?.to?.column ?? null) : [];
  useNamesAcross(track, thin.join(), lifted);

  const id = columns[at]?.id;
  useEffect(() => {
    if (!id || !phone) return;
    session.set(PLACE, id);
    turnedAt.current = id;
  }, [id, phone]);
  useLayoutEffect(() => {
    const el = track.current;
    const column = columnAt(current.findIndex((c) => c.id === turnedAt.current));
    if (phone || !el || !column) return;
    el.scrollLeft = column.offsetLeft - safeInsets().left;
  }, []);
  const noteFirst = () => {
    const el = track.current;
    if (phone || !el) return;
    const first = firstOf(el);
    const shown = first && current[[...el.children].indexOf(first)]?.id;
    if (shown) session.set(PLACE, shown);
  };
  useTabInView(names, id, overNames);

  // Follows the filter alone: a refresh must never move someone to another column
  useEffect(() => {
    if (!answered || !filtered || !phone || !columns[at] || cardsOf(columns[at]).length > 0) return;
    const found = columns.findIndex((c) => cardsOf(c).length > 0);
    if (found >= 0) go(found, 'instant');
  }, [filter, answered]);

  useEffect(() => {
    if (phone || selected === null) return;
    track.current
      ?.querySelector(`[data-ticket="${selected}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  if (columns.length === 0) return <p className="empty">This team has no board</p>;
  return (
    <>
      {phone && (
        <div className="board-names" role="tablist" aria-label="Columns" ref={names}>
          {columns.map((c, i) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={i === at}
              data-closed={(carried && !accepts(c, carried.card.type)) || undefined}
              data-named={carried?.named === i || undefined}
              onClick={() => go(i, 'smooth')}
            >
              {c.name}
              <span className="count">{countOf(c)}</span>
            </button>
          ))}
        </div>
      )}
      {!phone && filtered && columns.every(isBare) && (
        <div className="board-none">
          <NoTickets text="No tickets match" narrowed={narrowed} />
        </div>
      )}
      <KeepAcross track={track} thin={thin.join()} loose={lifted} />
      <div
        className="board-columns"
        data-movable={board.canMove || undefined}
        data-capped={thins || undefined}
        ref={track}
        onFocus={onFocus}
        onPointerDown={() => {
          byHand.current = true;
        }}
        onWheel={() => {
          byHand.current = true;
        }}
        onScroll={() => {
          settle();
          follow();
          if (byHand.current) noteFirst();
        }}
      >
        {shown.map((column, i) => (
          <section
            key={column.id}
            className="board-column"
            aria-label={column.name}
            data-here={i === at || undefined}
            data-thin={thin.includes(column.id) || undefined}
            data-closed={(carried && !accepts(column, carried.card.type)) || undefined}
          >
            {!phone && (
              <h2>
                <span className="ellipsis" title={column.name}>
                  {column.name}
                </span>
                <span className="count">{countOf(column)}</span>
              </h2>
            )}
            <PullRefresh onRefresh={() => refreshLists(space)}>
              <ColumnCards
                key={board.team}
                column={column}
                carried={
                  carried && [carried.from, carried.to].some((p) => p?.column === column.id) ? carried : null
                }
                loose={lifted}
                thin={thin.join()}
                filter={filter}
                selected={selected}
                empty={
                  phone && i === at && !column.more ? (filtered ? 'No tickets match' : 'No tickets') : null
                }
                narrowed={narrowed}
              />
              {column.more && (
                <MoreCards searching={searching} loading={loading} column={column.id} onMore={onMore} />
              )}
            </PullRefresh>
          </section>
        ))}
      </div>
    </>
  );
}

function NoTickets({ text, narrowed }: { text: string; narrowed: boolean }) {
  const { prefs } = useSpace();
  return (
    <div className="empty">
      <p>{text}</p>
      {narrowed && (
        <button type="button" className="button" onClick={() => prefs.set(cleared)}>
          Clear filters
        </button>
      )}
    </div>
  );
}

type MoreProps = {
  column: string;
  searching: boolean;
  loading: string | null;
  onMore: (column: string) => void;
};

function MoreCards({ column, searching, loading, onMore }: MoreProps) {
  if (searching)
    return (
      <p className="searching">
        <SyncIcon className="spin" /> Searching
      </p>
    );
  return (
    <button type="button" className="button wide" disabled={loading !== null} onClick={() => onMore(column)}>
      {loading === column ? <SyncIcon className="spin" /> : 'Load more'}
    </button>
  );
}

type CardsProps = {
  column: BoardColumn;
  carried: Carried | null;
  loose: boolean;
  /** The columns that are thin. With them the width of this one changes, and where its titles wrap. */
  thin: string;
  filter: string;
  selected: number | null;
  empty: string | null;
  narrowed: boolean;
};

const ColumnCards = memo(function ColumnCards(props: CardsProps) {
  const { column, carried, loose, filter, selected, empty, narrowed } = props;
  const place = carried && (carried.to ?? carried.from);
  const gapBefore = (group: CardGroup) => {
    if (!carried || !place || !inGroup(place, column.id, group)) return undefined;
    const others = group.cards.filter((c) => c.id !== carried.card.id);
    const home = place === carried.from ? group.cards.findIndex((c) => c.id === carried.card.id) : -1;
    return others[home >= 0 ? home : indexIn(column, others, carried.card, place)] ?? null;
  };
  const root = useRef<HTMLDivElement>(null);
  useKeptPlace(`column/${column.id}`, root);
  const gap = <li key="gap" className="card-gap" style={{ height: carried?.height }} />;
  return (
    <KeepPlace root={root} filter={filter} loose={loose} className="board-cards">
      {column.groups.length === 0 && empty && <NoTickets text={empty} narrowed={narrowed} />}
      {column.groups.map((group) => {
        const next = gapBefore(group);
        return (
          <section key={`${group.lane} ${group.done}`} data-lane={group.lane} data-done={group.done}>
            {group.name && <h3>{group.name}</h3>}
            <ul>
              {group.cards.map((card) => (
                <Fragment key={card.id}>
                  {card.id === next?.id && gap}
                  <CardRow card={card} selected={card.id === selected} away={card.id === carried?.card.id} />
                </Fragment>
              ))}
              {next === null && gap}
            </ul>
          </section>
        );
      })}
    </KeepPlace>
  );
});

function CardRow({ card, selected, away }: { card: Card; selected: boolean; away: boolean }) {
  return (
    <li data-ticket={card.id} data-away={away || undefined}>
      <Link to={paths.item(card.id)} className="card" aria-current={selected || undefined}>
        <span className="card-head">
          <TypeIcon type={card.type} />
          <span>{card.id}</span>
          {card.assignee && (
            <span className="card-who">
              <span className="ellipsis">{card.assignee.name}</span>
              <Avatar person={card.assignee} />
            </span>
          )}
        </span>
        <span className="card-title">{card.title}</span>
      </Link>
    </li>
  );
}
