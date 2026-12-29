import {
  AlertIcon,
  BeakerIcon,
  BookIcon,
  BugIcon,
  CommentIcon,
  FlameIcon,
  GearIcon,
  type Icon,
  IssueOpenedIcon,
  MilestoneIcon,
  StarIcon,
  TasklistIcon,
  TrophyIcon,
} from '@primer/octicons-react';
import type { CSSProperties } from 'react';
import type { TicketIcon, TicketRef, TicketType } from '../../../shared/types';

const icons: Record<TicketIcon, Icon> = {
  book: BookIcon,
  bug: BugIcon,
  milestone: MilestoneIcon,
  trophy: TrophyIcon,
  task: TasklistIcon,
  flask: BeakerIcon,
  comment: CommentIcon,
  flame: FlameIcon,
  alert: AlertIcon,
  star: StarIcon,
  gear: GearIcon,
  ticket: IssueOpenedIcon,
};

export const colored = (color: string) => ({ '--color': color }) as CSSProperties;

export function TypeIcon({ type, size = 16 }: { type: TicketType; size?: number }) {
  const Shape = icons[type.icon];
  return (
    <span className="ticket-type" style={colored(type.color)} title={type.name}>
      <Shape size={size} aria-label={type.name} />
    </span>
  );
}

export function TicketState({ state }: { state: TicketRef['state'] }) {
  return (
    <span className="ticket-state">
      <i style={colored(state.color)} />
      {state.name}
    </span>
  );
}
