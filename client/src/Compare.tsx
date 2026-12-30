import { XIcon } from '@primer/octicons-react';
import { type PointerEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { arrange, type Size } from './arrange';
import type { Picture } from './images';
import { pressed } from './pressed';
import { scaled } from './size';

const CLOSEST = 8;
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_MS = 300;
const STILL_PX = 8;
const DISMISS_DISTANCE = 110;
const CLOSE_MS = 200;
const GAP = 12;
const LABEL = 28;

type Point = { x: number; y: number };
type Props = {
  pictures: Picture[];
  sizes: Size[];
  first: number[];
  onSingle: (index: number) => void;
  onClose: () => void;
};

export function openCompare({ onSingle, onClose, ...props }: Props): () => void {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const remove = () => {
    root.unmount();
    host.remove();
  };
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    host.querySelector('dialog')?.classList.add('closing');
    window.setTimeout(remove, CLOSE_MS);
    onClose();
  };
  const single = (index: number) => {
    onSingle(index);
    window.setTimeout(remove);
  };
  root.render(<Compare {...props} onSingle={single} onClose={close} />);
  return close;
}

const middle = (points: Point[]): Point => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
});
const spread = ([a, b]: Point[]) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

function Compare({ pictures, sizes, first, onSingle, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(first);
  const [box, setBox] = useState<Size | null>(null);
  const labelled = shown.some((i) => pictures[i]?.alt);

  const layout = useMemo(() => {
    const chosen = shown.flatMap((i) => sizes[i] ?? []);
    return box && arrange(chosen, box, scaled(GAP), labelled ? scaled(LABEL) : 0);
  }, [box, shown, sizes, labelled]);
  const tallest = Math.max(...(layout?.places.map((p) => p.height) ?? [0]));
  const above = layout ? (layout.cell.height - tallest) / 2 : 0;

  const zoom = useSharedZoom(stage, layout?.cell ?? null, onClose);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    dialog.current?.focus();
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setBox({ width: Math.floor(width), height: Math.floor(height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const toggle = (index: number) => {
    const next = shown.includes(index)
      ? shown.filter((i) => i !== index)
      : [...shown, index].sort((a, b) => a - b);
    if (next.length > 0) setShown(next);
  };

  return (
    <dialog
      ref={dialog}
      className="compare"
      aria-label="Compare images"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (pressed(e.nativeEvent) !== 'compare') return;
        e.stopPropagation();
        onSingle(shown[0] ?? 0);
      }}
    >
      <div className="compare-bar">
        <button
          type="button"
          className="compare-toggle"
          aria-pressed="true"
          onClick={() => onSingle(shown[0] ?? 0)}
        >
          Compare
        </button>
        <button type="button" className="compare-close" aria-label="Close" onClick={onClose}>
          <XIcon size={24} />
        </button>
      </div>
      <div className="compare-stage" ref={stage} {...zoom}>
        {layout &&
          shown.map((i, at) => (
            <figure key={i} style={{ width: layout.cell.width }}>
              {labelled && (
                <figcaption style={{ height: scaled(LABEL), top: above }}>{pictures[i]?.alt}</figcaption>
              )}
              <div className="compare-cell" style={{ height: layout.cell.height }}>
                <div className="compare-layer" style={{ paddingTop: above }}>
                  <img
                    src={pictures[i]?.src}
                    alt={pictures[i]?.alt}
                    draggable={false}
                    style={layout.places[at]}
                  />
                </div>
              </div>
            </figure>
          ))}
      </div>
      {pictures.length > 2 && (
        <div className="compare-strip">
          {pictures.map((p, i) => (
            <button
              type="button"
              key={`${i}:${p.src}`}
              aria-pressed={shown.includes(i)}
              aria-label={p.alt || `Image ${i + 1}`}
              onClick={() => toggle(i)}
            >
              <img src={p.src} alt="" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </dialog>
  );
}

/** One zoom and position for every picture, moved by whichever of them is touched. */
function useSharedZoom(
  stage: React.RefObject<HTMLDivElement | null>,
  cell: Size | null,
  onDismiss: () => void,
) {
  const view = useRef({ zoom: 1, x: 0, y: 0 });
  const fingers = useRef(new Map<number, Point>());
  const origin = useRef<Point>({ x: 0, y: 0 });
  const press = useRef({ moved: 0, pulled: 0, wasSingle: true });
  const lastTap = useRef<Point & { at: number }>({ x: 0, y: 0, at: 0 });

  const paint = (glide = false) => {
    const el = stage.current;
    if (!el || !cell) return;
    const v = view.current;
    const [far, low] = [(cell.width * (v.zoom - 1)) / 2, (cell.height * (v.zoom - 1)) / 2];
    v.x = Math.min(far, Math.max(-far, v.x));
    v.y = Math.min(low, Math.max(-low, v.y));
    el.toggleAttribute('data-glide', glide);
    el.toggleAttribute('data-zoomed', v.zoom > 1);
    el.style.setProperty('--zoom', String(v.zoom));
    el.style.setProperty('--x', `${v.x}px`);
    el.style.setProperty('--y', `${v.y}px`);
  };
  const zoomTo = (at: Point, zoom: number, glide = false) => {
    const v = view.current;
    const to = Math.min(CLOSEST, Math.max(1, zoom));
    const by = to / v.zoom;
    v.x = at.x - (at.x - v.x) * by;
    v.y = at.y - (at.y - v.y) * by;
    v.zoom = to;
    paint(glide);
  };
  const centreOf = (target: EventTarget | null): Point => {
    const under = (target as HTMLElement | null)?.closest?.('.compare-cell');
    const rect = (under ?? stage.current?.querySelector('.compare-cell'))?.getBoundingClientRect();
    return rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : { x: 0, y: 0 };
  };
  const from = (p: Point): Point => ({ x: p.x - origin.current.x, y: p.y - origin.current.y });

  useLayoutEffect(() => {
    view.current = { zoom: 1, x: 0, y: 0 };
    paint();
  }, [cell]);

  const latest = useRef({ zoomTo, centreOf });
  latest.current = { zoomTo, centreOf };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const centre = latest.current.centreOf(e.target);
      const at = { x: e.clientX - centre.x, y: e.clientY - centre.y };
      latest.current.zoomTo(at, view.current.zoom * Math.exp(-e.deltaY / (e.ctrlKey ? 100 : 240)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [stage]);

  const pull = (by: number, settle = false) => {
    const el = dialogOf(stage.current);
    if (!el) return;
    el.toggleAttribute('data-settle', settle);
    el.style.setProperty('--pull', `${by}px`);
    el.style.setProperty('--fade', String(1 - Math.min(Math.abs(by) / 400, 0.7)));
  };

  const release = (e: PointerEvent) => {
    const at = fingers.current.get(e.pointerId);
    if (!at) return;
    fingers.current.delete(e.pointerId);
    if (fingers.current.size > 0) return;
    const { moved, pulled, wasSingle } = press.current;
    if (Math.abs(pulled) > DISMISS_DISTANCE) return onDismiss();
    if (pulled) pull(0, true);
    if (moved > STILL_PX || !wasSingle || e.type === 'pointercancel') return;
    const before = lastTap.current;
    const again =
      e.timeStamp - before.at < DOUBLE_TAP_MS && Math.hypot(at.x - before.x, at.y - before.y) < 30;
    lastTap.current = { ...at, at: again ? 0 : e.timeStamp };
    if (again) zoomTo(from(at), view.current.zoom > 1 ? 1 : DOUBLE_TAP_ZOOM, true);
  };

  return {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      if (fingers.current.size === 0) {
        origin.current = centreOf(e.target);
        press.current = { moved: 0, pulled: 0, wasSingle: true };
      } else press.current.wasSingle = false;
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (!fingers.current.has(e.pointerId)) return;
      const before = [...fingers.current.values()];
      fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...fingers.current.values()];
      const [was, is] = [middle(before), middle(after)];
      press.current.moved += Math.hypot(is.x - was.x, is.y - was.y);
      if (view.current.zoom === 1 && after.length === 1) {
        if (e.pointerType === 'mouse' || !press.current.wasSingle) return;
        press.current.pulled += is.y - was.y;
        if (press.current.moved > STILL_PX) pull(press.current.pulled);
        return;
      }
      view.current.x += is.x - was.x;
      view.current.y += is.y - was.y;
      zoomTo(from(is), view.current.zoom * (after.length > 1 ? spread(after) / spread(before) : 1));
    },
    onPointerUp: release,
    onPointerCancel: release,
  };
}

const dialogOf = (el: HTMLElement | null) => el?.closest('dialog') ?? null;
