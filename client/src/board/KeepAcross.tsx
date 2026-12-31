import { Component, type RefObject } from 'react';
import { safeInsets } from '../size';

type Props = { track: RefObject<HTMLElement | null>; thin: string; loose: boolean };
type Kept = { column: HTMLElement; before: number } | null;

/** The first column that shows at least half of itself. */
export function firstOf(track: HTMLElement): HTMLElement | undefined {
  const from = track.scrollLeft + safeInsets().left;
  const columns = [...track.children] as HTMLElement[];
  return columns.find(({ offsetLeft, offsetWidth }) => offsetLeft + offsetWidth / 2 > from);
}

/** Holds the first column on screen still when others before it become thin or wide, unless they are `loose`. */
export class KeepAcross extends Component<Props> {
  override getSnapshotBeforeUpdate(before: Props): Kept {
    const track = this.props.track.current;
    if (!track || before.thin === this.props.thin || before.loose || this.props.loose) return null;
    const column = track.scrollLeft > 0 && firstOf(track);
    return column ? { column, before: track.scrollLeft - column.offsetLeft } : null;
  }

  override componentDidUpdate(_before: Props, _state: unknown, kept: Kept) {
    if (kept?.column.isConnected && this.props.track.current)
      this.props.track.current.scrollLeft = kept.before + kept.column.offsetLeft;
  }

  override render() {
    return null;
  }
}
