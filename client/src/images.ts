import PhotoSwipe from 'photoswipe';
import 'photoswipe/style.css';
import { beside, type Size } from './arrange';
import { openCompare } from './Compare';
import { coverStatusBar } from './prefs';
import { pressed } from './pressed';
import { safeInsets } from './size';
import type { SpaceClient } from './space';

export type Picture = {
  src: string;
  alt: string;
  element?: HTMLImageElement | null;
  /** The table row it is in: pictures in one row are meant to be compared. */
  row?: Element | null;
};

const LOAD_TIMEOUT_MS = 4000;
const CLOSE_MS = 240;

async function measure({ src, element }: Picture): Promise<Size> {
  const image = element ?? new Image();
  if (!element) image.src = src;
  if (!image.complete || image.naturalWidth === 0) {
    image.loading = 'eager';
    await Promise.race([
      image.decode().catch(() => {}),
      new Promise((resolve) => window.setTimeout(resolve, LOAD_TIMEOUT_MS)),
    ]);
  }
  return { width: image.naturalWidth || 1200, height: image.naturalHeight || 900 };
}

/** Opens pictures over the whole screen: the one at `index`, or all of them next to each other. */
export async function openPictures(pictures: Picture[], index: number, together = false) {
  const sizes = await Promise.all(pictures.map(measure));
  let close = () => {};
  const uncover = coverStatusBar();
  const returned = closeOnBack(() => close());
  const leave = () => {
    window.setTimeout(uncover, CLOSE_MS);
    returned();
  };

  const showOne = (at: number, swapped: boolean) => {
    const viewer = createViewer(pictures, sizes, at, swapped);
    let swapping = false;
    const compare = () => {
      if (swapping) return;
      swapping = true;
      const shown = beside(
        pictures.map((p) => p.row ?? null),
        viewer.currIndex,
      );
      viewer.options.showHideAnimationType = 'none';
      showTogether(shown);
      onceOpen(viewer, () => viewer.close());
    };
    if (pictures.length > 1) addCompareButton(viewer, compare);
    viewer.on('close', () => {
      viewer.element?.classList.add('closing');
      if (!swapping) leave();
    });
    close = () => onceOpen(viewer, () => viewer.close());
    viewer.init();
  };
  const showTogether = (first: number[]) => {
    close = openCompare({ pictures, sizes, first, onSingle: (at) => showOne(at, true), onClose: leave });
  };

  if (together && pictures.length > 1) showTogether(pictures.map((_, i) => i));
  else showOne(index, false);
}

/** PhotoSwipe ignores being closed while it is still opening. */
function onceOpen(viewer: PhotoSwipe, act: () => void) {
  if (viewer.opener.isOpen) act();
  else viewer.on('openingAnimationEnd', act);
}

function addCompareButton(viewer: PhotoSwipe, onClick: () => void) {
  viewer.on('uiRegister', () => {
    viewer.ui?.registerElement({
      name: 'compare',
      order: 15,
      isButton: true,
      html: 'Compare',
      onClick,
    });
  });
  viewer.on('keydown', (e) => {
    if (pressed(e.originalEvent) !== 'compare') return;
    e.preventDefault();
    onClick();
  });
}

function createViewer(pictures: Picture[], sizes: Size[], index: number, swapped: boolean) {
  const viewer = new PhotoSwipe({
    dataSource: pictures.map((p, i) => ({
      src: p.src,
      msrc: p.src,
      alt: p.alt,
      width: sizes[i]?.width,
      height: sizes[i]?.height,
      element: p.element ?? undefined,
    })),
    index,
    bgOpacity: 1,
    showHideAnimationType: swapped ? 'none' : 'zoom',
    showAnimationDuration: 280,
    hideAnimationDuration: CLOSE_MS,
    easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
    wheelToZoom: true,
    loop: false,
    paddingFn: () => ({ top: 0, ...safeInsets() }),
    initialZoomLevel: 'fit',
    secondaryZoomLevel: (zoom) => {
      const fillsHeight = (zoom.panAreaSize?.y ?? 0) / (zoom.elementSize?.y ?? 1);
      return Math.min(zoom.max, Math.max(zoom.fit * 2.5, fillsHeight));
    },
    maxZoomLevel: (zoom) => Math.max(zoom.fit * 8, 3),
    tapAction: 'toggle-controls',
    doubleTapAction: 'zoom',
    errorMsg: 'This image could not be loaded',
  });

  viewer.addFilter('thumbEl', (el, data) => (data.element ?? el) as HTMLElement);
  viewer.addFilter('placeholderSrc', (src, content) => content.data.msrc ?? src);
  viewer.on('uiRegister', () => {
    viewer.ui?.registerElement({
      name: 'caption',
      order: 9,
      isButton: false,
      appendTo: 'root',
      onInit: (el, pswp) => {
        pswp.on('change', () => {
          el.textContent = pswp.currSlide?.data.alt ?? '';
          el.hidden = !el.textContent;
        });
      },
    });
  });

  return viewer;
}

/** Makes the back button call `close`; the function it returns is for when it closes some other way. */
function closeOnBack(close: () => void): () => void {
  history.pushState({ ...history.state, viewer: true }, '');
  let closedByBack = false;
  const onBack = (e: PopStateEvent) => {
    e.stopImmediatePropagation();
    closedByBack = true;
    close();
  };
  window.addEventListener('popstate', onBack, { capture: true, once: true });
  return () => {
    if (closedByBack) return;
    window.removeEventListener('popstate', onBack, { capture: true });
    window.addEventListener('popstate', (e) => e.stopImmediatePropagation(), { capture: true, once: true });
    history.back();
  };
}

const ATTACHMENT =
  /\/_apis\/(git\/repositories\/[^/]+\/pullRequests\/\d+\/attachments\/|wit\/attachments\/)/i;

export const pictureUrl = ({ url }: SpaceClient, src: string) =>
  ATTACHMENT.test(src) ? url(`/attachment?url=${encodeURIComponent(src)}`) : src;
