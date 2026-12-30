import {
  CheckCircleFillIcon,
  ChevronDownIcon,
  ClockIcon,
  CommentIcon,
  DotFillIcon,
  XCircleFillIcon,
} from '@primer/octicons-react';
import { type ReactNode, useRef, useState } from 'react';
import type { PrDetail, Vote } from '../../../shared/types';
import { useDrafts } from '../api';
import { Composer } from '../Composer';
import { plural } from '../format';
import { useSpace } from '../space';
import { peopleIn } from '../Threads';
import { usePhone } from '../ui/hooks';
import { Menu } from '../ui/Menu';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';

type Choice = { vote: Vote | null; label: string; icon: ReactNode; done: string };

const choices: Choice[] = [
  { vote: 10, label: 'Approve', icon: <CheckCircleFillIcon className="tone-good" />, done: 'Approved' },
  {
    vote: 5,
    label: 'Approve with suggestions',
    icon: <CheckCircleFillIcon className="tone-good" />,
    done: 'Approved with suggestions',
  },
  {
    vote: -5,
    label: 'Wait for author',
    icon: <ClockIcon className="tone-warn" />,
    done: 'Waiting for author',
  },
  { vote: -10, label: 'Reject', icon: <XCircleFillIcon className="tone-bad" />, done: 'Rejected' },
  { vote: null, label: 'Comment', icon: <CommentIcon className="tone-muted" />, done: 'Comments posted' },
];
const reset: Choice = {
  vote: 0,
  label: 'Reset vote',
  icon: <DotFillIcon className="tone-faint" />,
  done: 'Vote reset',
};

type SheetProps = { pr: PrDetail; myVote: Vote; onClose: () => void };

export function ReviewSheet({ pr, myVote, onClose }: SheetProps) {
  const sheet = useRef<SheetHandle>(null);
  return (
    <Sheet ref={sheet} title="Review" onClose={onClose}>
      <ReviewForm pr={pr} myVote={myVote} onDone={() => sheet.current?.close()} />
    </Sheet>
  );
}

export function ReviewForm({ pr, myVote, onDone }: { pr: PrDetail; myVote: Vote; onDone?: () => void }) {
  const { call, queryClient } = useSpace();
  const phone = usePhone();
  const drafts = useDrafts(pr.id).data?.length ?? 0;
  const mine = pr.group === 'mine';
  const comment = choices[4] as Choice;
  const available = pr.isDraft ? [comment] : myVote === 0 ? choices : [...choices, reset];
  const [picked, setPicked] = useState<Vote | null>(mine || pr.isDraft || myVote === 10 ? null : 10);
  const choice = available.find((c) => c.vote === picked) ?? comment;

  return (
    <div className="review">
      {phone && available.length > 1 && (
        <div className="choices" role="radiogroup" aria-label="Vote">
          {available.map((c) => (
            <button
              key={c.label}
              type="button"
              role="radio"
              aria-checked={c.vote === picked}
              onClick={() => setPicked(c.vote)}
            >
              {c.icon}
              <span>{c.label}</span>
            </button>
          ))}
        </div>
      )}
      <Composer
        subject={`/prs/${pr.id}`}
        storageKey={`review:${pr.id}`}
        placeholder="Comment"
        people={peopleIn(pr)}
        actions={({ text, busy, submit }) => {
          const empty = choice.vote === null && !text && drafts === 0;
          const label = drafts > 0 ? `${choice.label} + ${plural(drafts, 'comment')}` : choice.label;
          const button = (
            <button
              type="button"
              className="button primary"
              disabled={busy || empty}
              onClick={() =>
                submit(async (content) => {
                  try {
                    await call('POST', `/prs/${pr.id}/review`, { vote: choice.vote, content });
                  } catch (e) {
                    toast.error((e as Error).message);
                    queryClient.invalidateQueries({ queryKey: ['drafts', pr.id] });
                    throw e;
                  }
                  toast.success(choice.done);
                  await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ['pr', pr.id] }),
                    queryClient.invalidateQueries({ queryKey: ['drafts', pr.id] }),
                  ]);
                  onDone?.();
                })
              }
            >
              {label}
            </button>
          );
          if (phone || available.length === 1) return button;
          return (
            <span className="split-button">
              {button}
              <Menu
                title="Vote"
                align="end"
                className="button primary"
                items={available.map((c) => ({
                  label: c.label,
                  checked: c.vote === picked,
                  onSelect: () => setPicked(c.vote),
                }))}
              >
                <ChevronDownIcon />
              </Menu>
            </span>
          );
        }}
      />
    </div>
  );
}
