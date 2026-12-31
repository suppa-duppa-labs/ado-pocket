import { KebabHorizontalIcon } from '@primer/octicons-react';
import { useRef, useState } from 'react';
import type { Person, Ticket, TicketComment } from '../../../shared/types';
import { useTicketComments } from '../api';
import { Composer, toNames, unsentAt } from '../Composer';
import { ago, fullDate } from '../format';
import { Markdown } from '../Markdown';
import { usePrefs } from '../prefs';
import { useSpace } from '../space';
import { useKept } from '../turning';
import { Avatar } from '../ui/bits';
import { Menu } from '../ui/Menu';
import { Sheet, type SheetHandle } from '../ui/Sheet';

const peopleIn = ({ comments, assignee, mentions }: Ticket): Person[] => {
  const all = [
    ...comments.map((c) => c.author).reverse(),
    ...(assignee ? [assignee] : []),
    ...Object.entries(mentions).map(([id, name]) => ({ id, name })),
  ];
  return all.filter((p, i) => all.findIndex((o) => o.id === p.id) === i);
};

export function TicketTalk({ ticket }: { ticket: Ticket }) {
  const { id, comments, canComment } = ticket;
  const { add } = useTicketComments(id);
  const { newestFirst } = usePrefs();
  if (comments.length === 0 && !canComment) return null;
  const box = canComment && (
    <Composer
      subject={`/tickets/${id}`}
      storageKey={`ticket:${id}`}
      placeholder="Comment"
      people={peopleIn(ticket)}
      actions={({ text, busy, submit }) => (
        <button type="button" className="button primary" disabled={!text || busy} onClick={() => submit(add)}>
          Comment
        </button>
      )}
    />
  );
  return (
    <section className="ticket-talk" data-newest={newestFirst || undefined}>
      <h2>Comments {comments.length > 0 && <span className="count">{comments.length}</span>}</h2>
      {newestFirst && box}
      {comments.length > 0 && (
        <div className="thread">
          {(newestFirst ? comments.toReversed() : comments).map((c) => (
            <CommentView key={c.id} ticket={ticket} comment={c} />
          ))}
        </div>
      )}
      {!newestFirst && box}
    </section>
  );
}

function CommentView({ ticket, comment }: { ticket: Ticket; comment: TicketComment }) {
  const { id, mentions, canComment, url } = ticket;
  const { edit } = useTicketComments(id);
  const { storage } = useSpace();
  const storageKey = `ticket-edit:${id}:${comment.id}`;
  const [editing, setEditing] = useKept(
    storageKey,
    canComment && comment.editable && storage.get(unsentAt(storageKey)) !== null,
  );
  const [deleting, setDeleting] = useKept(`ticket-delete/${comment.id}`, false);
  return (
    <article className="comment" data-comment={comment.id}>
      <Avatar person={comment.author} size={24} />
      <div className="comment-head">
        <strong className="ellipsis">{comment.author.name}</strong>
        <time dateTime={comment.createdAt} title={fullDate(comment.createdAt)}>
          {ago(comment.createdAt)}
          {comment.edited && ', edited'}
        </time>
        <span className="spacer" />
        {comment.mine && canComment && (
          <Menu
            title="Comment"
            className="icon-button small"
            align="end"
            items={[
              comment.editable
                ? { label: 'Edit', onSelect: () => setEditing(true) }
                : {
                    label: 'Edit in Azure DevOps',
                    onSelect: () => window.open(url, '_blank', 'noreferrer'),
                  },
              { label: 'Delete', danger: true, onSelect: () => setDeleting(true) },
            ]}
          >
            <KebabHorizontalIcon />
          </Menu>
        )}
      </div>
      <div className="comment-main">
        {editing ? (
          <Composer
            subject={`/tickets/${id}`}
            storageKey={storageKey}
            placeholder="Edit comment"
            people={peopleIn(ticket)}
            initial={toNames(comment.content, mentions)}
            autoFocus
            onCancel={() => {
              storage.set(unsentAt(storageKey), null);
              setEditing(false);
            }}
            actions={({ text, busy, submit }) => (
              <button
                type="button"
                className="button primary"
                disabled={!text || busy}
                onClick={() =>
                  submit(async (content) => {
                    await edit(comment.id, content);
                    setEditing(false);
                  })
                }
              >
                Save
              </button>
            )}
          />
        ) : (
          <Markdown text={comment.content} mentions={mentions} />
        )}
      </div>
      {deleting && <DeleteSheet ticket={id} comment={comment.id} onClose={() => setDeleting(false)} />}
    </article>
  );
}

function DeleteSheet({ ticket, comment, onClose }: { ticket: number; comment: number; onClose: () => void }) {
  const { remove } = useTicketComments(ticket);
  const sheet = useRef<SheetHandle>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet
      ref={sheet}
      title="Delete comment?"
      size="small"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button danger"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await remove(comment).then(
              () => sheet.current?.close(),
              () => setBusy(false),
            );
          }}
        >
          Delete
        </button>
      }
    />
  );
}
