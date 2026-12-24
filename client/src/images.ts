import PhotoSwipe from 'photoswipe';
import 'photoswipe/style.css';

export type Picture = { src: string; alt: string; element?: HTMLImageElement | null };

const LOAD_TIMEOUT_MS = 4000;

async function measure({ src, element }: Picture): Promise<{ width: number; height: number }> {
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

export async function openPictures(pictures: Picture[], index: number) {
  const sizes = await Promise.all(pictures.map(measure));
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
    showHideAnimationType: 'zoom',
    showAnimationDuration: 280,
    hideAnimationDuration: 240,
    easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
    wheelToZoom: true,
    loop: false,
    padding: { top: 0, bottom: 0, left: 0, right: 0 },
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

  const entry = { ...history.state, viewer: true };
  history.pushState(entry, '');
  let closedByBack = false;
  const onBack = (e: PopStateEvent) => {
    e.stopImmediatePropagation();
    closedByBack = true;
    viewer.close();
  };
  window.addEventListener('popstate', onBack, { capture: true, once: true });
  viewer.on('close', () => {
    if (closedByBack) return;
    window.removeEventListener('popstate', onBack, { capture: true });
    window.addEventListener('popstate', (e) => e.stopImmediatePropagation(), { capture: true, once: true });
    history.back();
  });
  viewer.init();
}

const ATTACHMENT =
  /\/_apis\/(git\/repositories\/[^/]+\/pullRequests\/\d+\/attachments\/|wit\/attachments\/)/i;

export const pictureUrl = (src: string) =>
  ATTACHMENT.test(src) ? `/api/attachment?url=${encodeURIComponent(src)}` : src;
