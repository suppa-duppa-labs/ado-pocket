import { useCallback, useEffect, useRef, useState } from 'react';
import { type News, PICTURE, pictureOf } from '../../../shared/news';
import { tell, untold } from '../news';
import { isDark, usePrefs } from '../prefs';
import { useNavigation } from '../router';
import { usePresses, useTouch } from '../ui/hooks';
import { Sheet } from '../ui/Sheet';

export function WhatsNew({ news, onClose }: { news: News[]; onClose: () => void }) {
  usePrefs();
  const dark = isDark();
  useEffect(() => tell(news), [news]);
  return (
    <Sheet title="What's new" onClose={onClose}>
      {[...Map.groupBy(news, (n) => n.version)].map(([version, entries]) => (
        <section key={version} className="release">
          <h3>{version}</h3>
          {entries.map(({ id, title, text, picture }) => (
            <article key={id} className="news">
              <h4>{title}</h4>
              <p>{text}</p>
              {picture && (
                <picture>
                  {picture === 'moving' && (
                    <source
                      media="(prefers-reduced-motion: reduce)"
                      srcSet={`/news/${pictureOf(id, dark)}`}
                    />
                  )}
                  <img
                    src={`/news/${pictureOf(id, dark, picture === 'moving')}`}
                    {...PICTURE}
                    loading="lazy"
                    alt=""
                    onError={(e) => {
                      e.currentTarget.hidden = true;
                    }}
                  />
                </picture>
              )}
            </article>
          ))}
        </section>
      ))}
    </Sheet>
  );
}

const QUIET_MS = 1500;
const BUSY = '.splash, .bones, dialog[open], .pswp, div.toast';
const INPUTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove'];

const isWriting = () =>
  document.activeElement?.matches('input, textarea, select') ||
  [...document.querySelectorAll('textarea')].some((el) => el.value.trim() !== '' && el.checkVisibility());
const isBusy = () =>
  document.visibilityState !== 'visible' ||
  isWriting() ||
  [...document.querySelectorAll(BUSY)].some((el) => el.checkVisibility());

/** Tells what is new once nothing else is going on, and not over a page that a link or a notification opened. */
export function NewsPrompt() {
  const { route, arrived } = useNavigation();
  const touch = useTouch();
  const [shown, setShown] = useState<News[]>([]);
  const pressed = useRef(false);
  usePresses(
    useCallback((on: boolean) => {
      pressed.current = on;
    }, []),
  );
  const led = arrived && (route.pr ?? route.run ?? route.item) !== null;
  useEffect(() => {
    if (led || untold(touch).length === 0) return;
    let touchedAt = performance.now();
    const note = () => {
      touchedAt = performance.now();
    };
    const listening = new AbortController();
    for (const input of INPUTS)
      window.addEventListener(input, note, { capture: true, passive: true, signal: listening.signal });
    const timer = window.setInterval(() => {
      if (pressed.current || performance.now() - touchedAt < QUIET_MS || isBusy()) return;
      setShown(untold(touch));
      stop();
    }, 250);
    const stop = () => {
      listening.abort();
      window.clearInterval(timer);
    };
    return stop;
  }, [led, touch]);
  if (shown.length === 0) return null;
  return <WhatsNew news={shown} onClose={() => setShown([])} />;
}
