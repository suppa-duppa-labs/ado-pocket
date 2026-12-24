import { KebabHorizontalIcon, ShareIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useState } from 'react';
import { navigate } from './router';
import { Front } from './SignIn';

type InstallPrompt = Event & { prompt: () => Promise<unknown> };

let offered: InstallPrompt | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  offered = e as InstallPrompt;
  window.dispatchEvent(new Event('installoffer'));
});

const agent = navigator.userAgent;
const apple = /iPhone|iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const safari = apple && !/CriOS|FxiOS|EdgiOS/.test(agent);
export const onPhone = apple || /Android/.test(agent);

const steps: ReactNode[] = apple
  ? [
      safari ? (
        <>
          Tap <KebabHorizontalIcon aria-label="More" /> then <ShareIcon /> <b>Share</b>
        </>
      ) : (
        <>
          Tap <ShareIcon /> <b>Share</b> in the address bar
        </>
      ),
      <>
        Scroll down to <b>Add to Home Screen</b>
      </>,
      <>
        Tap <b>Add</b>
      </>,
    ]
  : [
      <>
        Tap <KebabHorizontalIcon aria-label="More" className="upright" />
      </>,
      <>
        Tap <b>Add to Home screen</b>
      </>,
      <>
        Tap <b>{window.isSecureContext ? 'Install' : 'Add'}</b>
      </>,
    ];

export function Install() {
  const [prompt, setPrompt] = useState(offered);
  useEffect(() => {
    const show = () => setPrompt(offered);
    window.addEventListener('installoffer', show);
    return () => window.removeEventListener('installoffer', show);
  }, []);
  return (
    <Front title="Put ADO Pocket on your Home Screen">
      {prompt ? (
        <button type="button" className="button primary big" onClick={() => prompt.prompt()}>
          Install
        </button>
      ) : (
        <ol className="steps">
          {steps.map((step, i) => (
            <li key={i}>
              <span>{step}</span>
            </li>
          ))}
        </ol>
      )}
      <button
        type="button"
        className="link-button"
        onClick={() => navigate('/', { replace: true, animate: false })}
      >
        Continue in the browser
      </button>
    </Front>
  );
}
