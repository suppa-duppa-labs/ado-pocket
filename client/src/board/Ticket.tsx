import { CommentIcon, KebabHorizontalIcon, ProjectIcon } from '@primer/octicons-react';
import { useRef } from 'react';
import type { Ticket, TicketRef } from '../../../shared/types';
import { usePublish } from '../api';
import { plural } from '../format';
import { Markdown } from '../Markdown';
import { Section } from '../pr/Details';
import { linkItem, prRowMenu } from '../pr/PrMenu';
import { useStill } from '../pr/still';
import { usePrefs } from '../prefs';
import { paths } from '../router';
import { useKept, useKeptPlace } from '../turning';
import { Avatar } from '../ui/bits';
import { Link } from '../ui/Link';
import { Menu } from '../ui/Menu';
import { PrIcon } from '../ui/PrIcon';
import { TicketState, TypeIcon } from './bits';
import { MoveSheet, useTicketBoard } from './MoveSheet';
import { TicketTalk } from './Talk';

export function TicketMenu({ ticket }: { ticket: Ticket }) {
  const [moving, setMoving] = useKept(`moving/${ticket.id}`, false);
  const board = useTicketBoard(ticket.id);
  return (
    <>
      <Menu
        title="Ticket"
        className="icon-button"
        align="end"
        items={[
          ...(board ? [{ label: 'Move', onSelect: () => setMoving(true) }] : []),
          linkItem(ticket.url),
          {
            label: 'Open in Azure DevOps',
            onSelect: () => window.open(ticket.url, '_blank', 'noreferrer'),
          },
        ]}
      >
        <KebabHorizontalIcon size={20} />
      </Menu>
      {moving && board && <MoveSheet board={board} id={ticket.id} onClose={() => setMoving(false)} />}
    </>
  );
}

export function TicketTalkButton({ ticket }: { ticket: Ticket }) {
  const { comments, canComment } = ticket;
  if (comments.length === 0 && !canComment) return null;
  return (
    <button
      type="button"
      className="icon-button to-talk"
      aria-label={comments.length > 0 ? plural(comments.length, 'comment') : 'Comments'}
      onClick={(e) =>
        e.currentTarget
          .closest('.screen, .ticket-pane')
          ?.querySelector('.ticket-talk')
          ?.scrollIntoView({ behavior: 'smooth' })
      }
    >
      <CommentIcon size={20} />
      {comments.length > 0 && comments.length}
    </button>
  );
}

const TALK = { list: '.ticket-talk', items: ':scope > :not(.thread), [data-comment]' };

export function TicketView({ ticket }: { ticket: Ticket }) {
  const { column, assignee, texts, parent, children, prs, mentions } = ticket;
  const root = useRef<HTMLDivElement>(null);
  const { newestFirst, size } = usePrefs();
  const publish = usePublish();
  useStill(root, newestFirst && ticket.comments.length > 0, `${size}`, TALK);
  useKeptPlace(`ticket/${ticket.id}`, root);
  return (
    <div className="conversation ticket" ref={root}>
      <div className="ticket-story">
        <div className="conversation-main">
          <h1>{ticket.title}</h1>
          <div className="byline">
            <TicketState state={ticket.state} />
            {column && (
              <span className="ticket-column">
                <ProjectIcon /> {column}
              </span>
            )}
            <span className="ticket-who">
              {assignee && <Avatar person={assignee} />}
              {assignee?.name ?? 'Unassigned'}
            </span>
          </div>
          {texts.map(({ name, content }) => (
            <section key={name} className="ticket-text">
              {name !== 'Description' && <h2>{name}</h2>}
              <Markdown text={content} mentions={mentions} />
            </section>
          ))}
        </div>
        {(parent || children.length > 0 || prs.length > 0) && (
          <aside className="details">
            {parent && (
              <Section title="Parent">
                <TicketRefs refs={[parent]} />
              </Section>
            )}
            {children.length > 0 && (
              <Section title="Children">
                <TicketRefs refs={children} />
              </Section>
            )}
            {prs.length > 0 && (
              <Section title="Pull requests">
                <ul>
                  {prs.map((pr) => (
                    <li key={pr.id}>
                      <PrIcon pr={pr} />
                      {pr.url ? (
                        <a
                          {...prRowMenu(pr.title, pr.link)}
                          className="clamp"
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          !{pr.id} {pr.title}
                        </a>
                      ) : (
                        <Link
                          {...prRowMenu(pr.title, pr.link, pr.canPublish ? () => publish(pr.id) : undefined)}
                          className="clamp"
                          to={paths.pr(pr.id)}
                          over
                        >
                          !{pr.id} {pr.title}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </Section>
            )}
          </aside>
        )}
      </div>
      <TicketTalk ticket={ticket} />
    </div>
  );
}

function TicketRefs({ refs }: { refs: TicketRef[] }) {
  return (
    <ul>
      {refs.map((r) => (
        <li key={r.id}>
          <TypeIcon type={r.type} />
          <Link className="clamp" to={paths.item(r.id)} over>
            {r.title}
          </Link>
          <TicketState state={r.state} />
        </li>
      ))}
    </ul>
  );
}
