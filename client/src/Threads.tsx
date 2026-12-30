import {
  CheckIcon,
  ChevronDownIcon,
  CommentIcon,
  FileDiffIcon,
  KebabHorizontalIcon,
  ThumbsupIcon,
} from '@primer/octicons-react';
import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { suggestionsIn } from '../../shared/suggestions';
import type { ChangedFile, Comment, Draft, PrDetail, Thread, ThreadStatus } from '../../shared/types';
import { fetchLines, useFiles, usePrAction, useSuggestions } from './api';
import { Composer, toNames, unsentAt } from './Composer';
import { useFold } from './folds';
import { ago, fullDate, plural, splitPath, threadLabel } from './format';
import { Markdown } from './Markdown';
import { newId } from './plain';
import { bringThread } from './pr/bring';
import { changeBelow } from './pr/still';
import { Tokens } from './pr/Tokens';
import { everything, paths } from './router';
import { SuggestedIn } from './Suggestion';
import { useSpace } from './space';
import { useKept } from './turning';
import { Avatar } from './ui/bits';
import { Menu, type MenuItem } from './ui/Menu';
import { toast } from './ui/Toast';

const settable: Exclude<ThreadStatus, 'unknown'>[] = [
  'active',
  'pending',
  'fixed',
  'wontFix',
  'closed',
  'byDesign',
];

export const isOpen = (t: Thread) => t.status === 'active' || t.status === 'pending';

export const peopleIn = (pr: PrDetail) => {
  const all = [pr.author, ...pr.reviewers, ...pr.threads.flatMap((t) => t.comments.map((c) => c.author))];
  return all.filter((p, i) => all.findIndex((o) => o.id === p.id) === i);
};

type Props = { pr: PrDetail; thread: Thread; showPlace?: boolean; inAllChanges?: boolean };

export function ThreadCard({ pr, thread, showPlace = false, inAllChanges = false }: Props) {
  const { call, queryClient, storage } = useSpace();
  const act = usePrAction(pr.id);
  const own = `thread/${thread.id}/${showPlace}`;
  const [usual] = useKept(`${own}/open`, isOpen(thread) || thread.status === 'unknown');
  const [chosen, setOpen] = useFold(pr, thread.id);
  const open = chosen ?? usual;
  const wasOpen = useRef(false);
  if (open) wasOpen.current = true;
  const [replying, setReplying] = useKept(`${own}/reply`, false);
  const first = thread.comments[0];
  if (!first) return null;

  const setStatus = (status: Exclude<ThreadStatus, 'unknown'>) => {
    setOpen(status === 'active' || status === 'pending');
    return act('PATCH', `/threads/${thread.id}`, { status }, (p) => ({
      ...p,
      threads: p.threads.map((t) => (t.id === thread.id ? { ...t, status } : t)),
    }));
  };
  const statusItems: MenuItem[] = settable.map((s) => ({
    label: threadLabel[s],
    checked: s === thread.status,
    onSelect: () => setStatus(s),
  }));

  const replyKey = `reply:${pr.id}:${thread.id}`;
  const unsent = replying && storage.get(unsentAt(replyKey))?.trim();
  const place = showPlace ? thread.anchor : null;
  const comments = plural(thread.comments.length, 'comment');
  const body = (
    <div className="thread-body" hidden={!open}>
      {place && <Snippet pr={pr} anchor={place} />}
      <div className="thread-comments">
        {thread.comments.map((c) => (
          <CommentView
            key={c.id}
            pr={pr}
            thread={thread}
            comment={c}
            own={own}
            onApplied={() => setOpen(false)}
          />
        ))}
      </div>
      {replying ? (
        <Composer
          subject={`/prs/${pr.id}`}
          storageKey={replyKey}
          placeholder="Reply"
          people={peopleIn(pr)}
          autoFocus
          onCancel={() => setReplying(false)}
          actions={({ text, busy, submit }) => {
            const send = (after?: Exclude<ThreadStatus, 'unknown'>) =>
              submit(async (content) => {
                await call('POST', `/prs/${pr.id}/threads/${thread.id}/comments`, { content }).catch((e) => {
                  toast.error(e.message);
                  throw e;
                });
                setReplying(false);
                if (after) await setStatus(after);
                else await queryClient.invalidateQueries({ queryKey: ['pr', pr.id] });
              });
            return (
              <>
                {isOpen(thread) && (
                  <button
                    type="button"
                    className="button"
                    disabled={!text || busy}
                    onClick={() => send('fixed')}
                  >
                    Reply and resolve
                  </button>
                )}
                <button
                  type="button"
                  className="button primary"
                  disabled={!text || busy}
                  onClick={() => send()}
                >
                  Reply
                </button>
              </>
            );
          }}
        />
      ) : (
        pr.canEdit && (
          <footer className="thread-foot">
            <button type="button" className="reply-prompt" onClick={() => setReplying(true)}>
              Reply
            </button>
            {isOpen(thread) ? (
              <span className="split-button">
                <button type="button" className="button" onClick={() => setStatus('fixed')}>
                  Resolve
                </button>
                <Menu title="Status" items={statusItems} className="button" align="end">
                  <ChevronDownIcon />
                </Menu>
              </span>
            ) : (
              <Menu title="Status" items={statusItems} className="button" align="end">
                {threadLabel[thread.status]} <ChevronDownIcon />
              </Menu>
            )}
          </footer>
        )
      )}
    </div>
  );
  return (
    <article className={open ? 'thread' : 'thread folded'} data-thread={thread.id}>
      <header className="thread-head">
        <button
          type="button"
          className="thread-fold"
          aria-expanded={open}
          title={place?.path}
          onClick={(e) => changeBelow(e.currentTarget, () => setOpen(!open))}
        >
          <ChevronDownIcon className="twist" />
          {isOpen(thread) || thread.status === 'unknown' ? (
            <CommentIcon />
          ) : (
            <CheckIcon className="tone-good" />
          )}
          <span className="ellipsis">
            {open
              ? place
                ? placeName(place)
                : comments
              : `${first.author.name}: ${toNames(first.content, pr.mentions)}`}
          </span>
          {!open && (
            <span className={unsent ? 'tag tone-warn' : 'tag'}>
              {unsent ? 'Not posted' : threadLabel[thread.status]}
            </span>
          )}
        </button>
        {place && !inAllChanges && <ShowInChanges pr={pr} thread={thread.id} path={place.path} />}
      </header>
      {wasOpen.current && body}
    </article>
  );
}

type Anchor = NonNullable<Thread['anchor']>;

function placeName(anchor: Anchor) {
  const [, name] = splitPath(anchor.path);
  if (!('side' in anchor)) return name;
  return `${name}:${anchor.start === anchor.end ? anchor.end : `${anchor.start}-${anchor.end}`}`;
}

const fileAt = (files: ChangedFile[] | undefined, path: string) =>
  files?.find((f) => f.path === path || f.oldPath === path);

function ShowInChanges({ pr, thread, path }: { pr: PrDetail; thread: Thread['id']; path: string }) {
  const { navigate } = useSpace().navigation;
  const file = fileAt(useFiles(pr, everything).data?.files, path);
  return (
    <button
      type="button"
      className="icon-button"
      aria-label="Show in changes"
      title="Show in changes"
      onClick={(e) => {
        navigate(paths.file(pr.id, file?.path ?? path));
        if (e.currentTarget.closest('[data-beside]')) bringThread(thread);
      }}
    >
      <FileDiffIcon />
    </button>
  );
}

function Snippet({ pr, anchor }: { pr: PrDetail; anchor: Anchor }) {
  const space = useSpace();
  const files = useFiles(pr, everything);
  const file = fileAt(files.data?.files, anchor.path);
  const lines = 'side' in anchor ? anchor : null;
  const sha = lines?.side === 'left' ? file?.oldSha : file?.newSha;
  const from = lines ? Math.max(lines.start, lines.end - 4) : 0;
  const code = useQuery({
    queryKey: ['snippet', sha, anchor.path, from, lines?.end],
    queryFn: () => fetchLines(space, pr.repo.id, anchor.path, sha ?? '', from, lines?.end ?? from),
    enabled: Boolean(lines && sha),
    staleTime: Number.POSITIVE_INFINITY,
  });
  // Its room is there from the start, or a press on what is below would miss when the code comes.
  const isComing = lines && (files.isPending || code.isLoading);
  const shown = code.data ?? (isComing ? Array.from({ length: lines.end - from + 1 }, () => []) : []);
  if (shown.length === 0) return null;
  return (
    <code className="snippet">
      {shown.map((tokens, i) => (
        <span key={i}>
          <i>{from + i}</i>
          <Tokens tokens={tokens} />
        </span>
      ))}
    </code>
  );
}

type CommentProps = { pr: PrDetail; thread: Thread; comment: Comment; own: string; onApplied: () => void };

function CommentView({ pr, thread, comment, own, onApplied }: CommentProps) {
  const { call, queryClient } = useSpace();
  const act = usePrAction(pr.id);
  const [editing, setEditing] = useKept(`${own}/edit/${comment.id}`, false);
  const suggestions = useSuggestions(pr.id, suggestionsIn(comment.content).length > 0);
  const found = (suggestions.data ?? []).filter((s) => s.thread === thread.id && s.comment === comment.id);
  const path = `/threads/${thread.id}/comments/${comment.id}`;
  const me = queryClient.getQueryData<{ me: { id: string; name: string } | null }>(['session'])?.me;
  const liked = comment.likes.some((p) => p.id === me?.id);
  const change = (fn: (c: Comment) => Comment) => (p: PrDetail) => ({
    ...p,
    threads: p.threads.map((t) =>
      t.id === thread.id ? { ...t, comments: t.comments.map((c) => (c.id === comment.id ? fn(c) : c)) } : t,
    ),
  });
  const like = () =>
    act(
      'PUT',
      `${path}/like`,
      { liked: !liked },
      change((c) => ({
        ...c,
        likes: liked ? c.likes.filter((p) => p.id !== me?.id) : me ? [...c.likes, me] : c.likes,
      })),
    );
  const items: MenuItem[] = [
    { label: 'Edit', onSelect: () => setEditing(true) },
    {
      label: 'Delete',
      danger: true,
      onSelect: () =>
        act('DELETE', path, undefined, (p) => ({
          ...p,
          threads: p.threads
            .map((t) =>
              t.id === thread.id ? { ...t, comments: t.comments.filter((c) => c.id !== comment.id) } : t,
            )
            .filter((t) => t.comments.length > 0),
        })),
    },
  ];
  return (
    <div className="comment">
      <Avatar person={comment.author} size={24} />
      <div className="comment-main">
        <div className="comment-head">
          <strong>{comment.author.name}</strong>
          <time dateTime={comment.createdAt} title={fullDate(comment.createdAt)}>
            {ago(comment.createdAt)}
          </time>
          <span className="spacer" />
          <button
            type="button"
            className="like"
            aria-pressed={liked}
            aria-label={comment.likes.length > 0 ? plural(comment.likes.length, 'like') : 'Like'}
            title={comment.likes.map((p) => p.name).join(', ')}
            onClick={like}
          >
            <ThumbsupIcon /> {comment.likes.length > 0 && comment.likes.length}
          </button>
          {comment.mine && (
            <Menu title="Comment" items={items} className="icon-button small" align="end">
              <KebabHorizontalIcon />
            </Menu>
          )}
        </div>
        {editing ? (
          <Composer
            subject={`/prs/${pr.id}`}
            storageKey={`edit:${pr.id}:${thread.id}:${comment.id}`}
            placeholder="Edit comment"
            people={peopleIn(pr)}
            initial={toNames(comment.content, pr.mentions)}
            autoFocus
            onCancel={() => setEditing(false)}
            actions={({ text, busy, submit }) => (
              <button
                type="button"
                className="button primary"
                disabled={!text || busy}
                onClick={() =>
                  submit(async (content) => {
                    await call('PATCH', `/prs/${pr.id}${path}`, { content }).catch((e) => {
                      toast.error(e.message);
                      throw e;
                    });
                    await queryClient.invalidateQueries({ queryKey: ['pr', pr.id] });
                    setEditing(false);
                  })
                }
              >
                Save
              </button>
            )}
          />
        ) : (
          <SuggestedIn.Provider value={{ pr: pr.id, found, onApplied }}>
            <Markdown text={comment.content} mentions={pr.mentions} pr={pr} />
          </SuggestedIn.Provider>
        )}
      </div>
    </div>
  );
}

export function DraftCard({ draft, pr }: { draft: Draft; pr: PrDetail }) {
  const { call, queryClient } = useSpace();
  const [editing, setEditing] = useKept(`draft/${draft.id}`, false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['drafts', pr.id] });
  const remove = async () => {
    await call('DELETE', `/prs/${pr.id}/drafts/${draft.id}`).catch((e) => toast.error(e.message));
    refresh();
  };
  if (editing) {
    return (
      <Composer
        subject={`/prs/${pr.id}`}
        storageKey={`draft:${draft.id}`}
        placeholder="Edit comment"
        people={peopleIn(pr)}
        initial={toNames(draft.content, pr.mentions)}
        autoFocus
        onCancel={() => setEditing(false)}
        actions={({ text, busy, submit }) => (
          <button
            type="button"
            className="button primary"
            disabled={!text || busy}
            onClick={() =>
              submit(async (content) => {
                await call('PUT', `/prs/${pr.id}/drafts/${draft.id}`, { anchor: draft.anchor, content });
                await refresh();
                setEditing(false);
              })
            }
          >
            Save
          </button>
        )}
      />
    );
  }
  return (
    <article className="thread draft">
      <div className="comment">
        <CommentIcon />
        <div className="comment-main">
          <div className="comment-head">
            <span className="tag">Not posted</span>
            <span className="spacer" />
            <Menu
              title="Comment"
              className="icon-button small"
              align="end"
              items={[
                { label: 'Edit', onSelect: () => setEditing(true) },
                { label: 'Delete', danger: true, onSelect: remove },
              ]}
            >
              <KebabHorizontalIcon />
            </Menu>
          </div>
          <Markdown text={draft.content} mentions={pr.mentions} pr={pr} />
        </div>
      </div>
    </article>
  );
}

export function NewCommentBox({
  pr,
  draft,
  suggestion,
  autoFocus,
  onDone,
  onSent,
  storageKey,
}: {
  pr: PrDetail;
  draft: Pick<Draft, 'anchor'>;
  suggestion?: string;
  autoFocus?: boolean;
  onDone?: () => void;
  onSent?: (thread: number) => void;
  storageKey: string;
}) {
  const { call, queryClient } = useSpace();
  const guard = (e: Error) => {
    toast.error(e.message);
    throw e;
  };
  return (
    <Composer
      subject={`/prs/${pr.id}`}
      storageKey={storageKey}
      placeholder="Comment"
      people={peopleIn(pr)}
      suggestion={suggestion}
      autoFocus={autoFocus}
      onCancel={onDone}
      actions={({ text, busy, submit }) => (
        <>
          {draft.anchor && (
            <button
              type="button"
              className="button"
              disabled={!text || busy}
              onClick={() =>
                submit(async (content) => {
                  await call('PUT', `/prs/${pr.id}/drafts/${newId()}`, {
                    anchor: draft.anchor,
                    content,
                  }).catch(guard);
                  await queryClient.invalidateQueries({ queryKey: ['drafts', pr.id] });
                  onDone?.();
                })
              }
            >
              Add to review
            </button>
          )}
          <button
            type="button"
            className="button primary"
            disabled={!text || busy}
            onClick={() =>
              submit(async (content) => {
                const body = { anchor: draft.anchor, content };
                const { id } = await call<{ id: number }>('POST', `/prs/${pr.id}/threads`, body).catch(guard);
                onSent?.(id);
                await queryClient.invalidateQueries({ queryKey: ['pr', pr.id] });
                onDone?.();
              })
            }
          >
            Comment
          </button>
        </>
      )}
    />
  );
}
