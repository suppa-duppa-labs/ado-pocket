import { Component, type ReactNode } from 'react';
import { placesIn } from '../size';

type Props = { root: HTMLElement | null; order: string; children: ReactNode };
type Restore = (() => void) | null;

function selectedIn(root: HTMLElement): Restore {
  const selection = window.getSelection();
  const { anchorNode, anchorOffset, focusNode, focusOffset, isCollapsed } = selection ?? {};
  if (!selection || !anchorNode || !focusNode || isCollapsed || !root.contains(anchorNode)) return null;
  return () => {
    if (anchorNode.isConnected && focusNode.isConnected)
      selection.setBaseAndExtent(anchorNode, anchorOffset ?? 0, focusNode, focusOffset ?? 0);
  };
}

/**
 * Keeps what the parts of `root` are scrolled to, and what is selected in them, when `order` changes. To the browser
 * a part that changes places is a new one, which starts at its top and runs its animations again.
 */
export class KeepShown extends Component<Props> {
  override getSnapshotBeforeUpdate({ order }: Props): Restore {
    const { root } = this.props;
    if (!root || order === this.props.order) return null;
    const scroll = placesIn(root.querySelectorAll('*'));
    const select = selectedIn(root);
    for (const el of root.querySelectorAll('.flash')) el.classList.remove('flash');
    return () => {
      scroll();
      select?.();
    };
  }

  override componentDidUpdate(_before: Props, _state: unknown, restore: Restore) {
    restore?.();
  }

  override render() {
    return this.props.children;
  }
}
