import {
  CheckIcon,
  ChevronDownIcon,
  CommentIcon,
  FileIcon,
  KebabHorizontalIcon,
  ThumbsupIcon,
} from '@primer/octicons-react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { Comment, Draft, PrDetail, Thread, ThreadStatus } from '../../shared/types';
import { call, fetchLines, queryClient, useFiles, usePrAction } from './api';
import { Composer, toNames } from './Composer';
import { ago, fullDate, plural, splitPath, threadLabel } from './format';
import { Markdown } from './Markdown';
import { newId } from './plain';
import { Tokens } from './pr/Tokens';
import { everything, navigate, paths } from './router';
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

type Props = { pr: PrDetail; thread: Thread; showPlace?: boolean };

export function ThreadCard({ pr, thread, showPlace = false }: Props) {
  const act = usePrAction(pr.id);
  const [open, setOpen] = useState(isOpen(thread) || thread.status === 'unknown');
  const [replying, setReplying] = useState(false);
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

  if (!open) {
    return (
      <button type="button" className="thread folded" data-thread={thread.id} onClick={() => setOpen(true)}>
        <CheckIcon className="tone-good" />
        <span className="ellipsis">
          {first.author.name}: {toNames(first.content, pr.mentions)}
        </span>
        <span className="tag">{threadLabel[thread.status]}</span>
      </button>
    );
  }
  return (
    <article className="thread" data-thread={thread.id}>
      {showPlace && thread.anchor && <Place pr={pr} thread={thread} />}
      <div className="thread-comments">
        {thread.comments.map((c) => (
          <CommentView key={c.id} pr={pr} thread={thread} comment={c} />
        ))}
      </div>
      {replying ? (
        <Composer
          prId={pr.id}
          storageKey={`reply:${pr.id}:${thread.id}`}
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
    </article>
  );
}

function Place({ pr, thread }: { pr: PrDetail; thread: Thread }) {
  const { anchor } = thread;
  const files = useFiles(pr, everything);
  const file = files.data?.files.find((f) => f.path === anchor?.path || f.oldPath === anchor?.path);
  const lines = anchor && 'side' in anchor ? anchor : null;
  const sha = lines?.side === 'left' ? file?.oldSha : file?.newSha;
  const from = lines ? Math.max(lines.start, lines.end - 4) : 0;
  const code = useQuery({
    queryKey: ['snippet', sha, anchor?.path, from, lines?.end],
    queryFn: () => fetchLines(pr.repo.id, anchor?.path ?? '', sha ?? '', from, lines?.end ?? from),
    enabled: Boolean(lines && sha),
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (!anchor) return null;
  const [, name] = splitPath(anchor.path);
  const range = lines ? (lines.start === lines.end ? `:${lines.end}` : `:${lines.start}-${lines.end}`) : '';
  return (
    <button
      type="button"
      className="place"
      title={anchor.path}
      onClick={() => navigate(paths.file(pr.id, file?.path ?? anchor.path))}
    >
      <span className="place-name">
        <FileIcon />
        <span className="ellipsis">
          {name}
          {range}
        </span>
      </span>
      {code.data && code.data.length > 0 && (
        <code className="snippet">
          {code.data.map((tokens, i) => (
            <span key={i}>
              <i>{from + i}</i>
              <Tokens tokens={tokens} />
            </span>
          ))}
        </code>
      )}
    </button>
  );
}

function CommentView({ pr, thread, comment }: { pr: PrDetail; thread: Thread; comment: Comment }) {
  const act = usePrAction(pr.id);
  const [editing, setEditing] = useState(false);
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
            prId={pr.id}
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
          <Markdown text={comment.content} mentions={pr.mentions} />
        )}
      </div>
    </div>
  );
}

export function DraftCard({ draft, pr }: { draft: Draft; pr: PrDetail }) {
  const [editing, setEditing] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['drafts', pr.id] });
  const remove = async () => {
    await call('DELETE', `/prs/${pr.id}/drafts/${draft.id}`).catch((e) => toast.error(e.message));
    refresh();
  };
  if (editing) {
    return (
      <Composer
        prId={pr.id}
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
          <Markdown text={draft.content} mentions={pr.mentions} />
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
  storageKey,
}: {
  pr: PrDetail;
  draft: Pick<Draft, 'anchor'>;
  suggestion?: string;
  autoFocus?: boolean;
  onDone?: () => void;
  storageKey: string;
}) {
  const guard = (e: Error) => {
    toast.error(e.message);
    throw e;
  };
  return (
    <Composer
      prId={pr.id}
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
                await call('POST', `/prs/${pr.id}/threads`, { anchor: draft.anchor, content }).catch(guard);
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
