import { useRef, useState } from 'react';
import type { ChangedFile } from '../../../shared/types';
import { openPictures } from '../images';
import { Segmented } from '../ui/bits';

type Mode = 'side' | 'swipe' | 'fade';
const modes: { value: Mode; label: string }[] = [
  { value: 'side', label: '2-up' },
  { value: 'swipe', label: 'Swipe' },
  { value: 'fade', label: 'Onion skin' },
];

export function ImageDiff({ repoId, file }: { repoId: string; file: ChangedFile }) {
  const [mode, setMode] = useState<Mode>('side');
  const [amount, setAmount] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const url = (sha: string, path: string) =>
    `/api/repos/${repoId}/blob/${sha}?name=${encodeURIComponent(path)}`;
  const before = file.oldSha && { src: url(file.oldSha, file.oldPath ?? file.path), alt: 'Before' };
  const after = file.newSha && { src: url(file.newSha, file.path), alt: 'After' };
  const both = before && after;
  const pictures = [before, after].filter((p) => p !== null && p !== '') as { src: string; alt: string }[];
  const open = (index: number) => {
    const images = [...(box.current?.querySelectorAll('img') ?? [])];
    openPictures(
      pictures.map((p, i) => ({ ...p, element: images[i] })),
      index,
      true,
    );
  };
  return (
    <div className="diff-scroll image-diff">
      {both && <Segmented label="Compare" value={mode} options={modes} onChange={setMode} />}
      {mode === 'side' || !both ? (
        <div className="image-pair" ref={box}>
          {pictures.map((p, i) => (
            <figure key={p.alt} data-side={p.alt.toLowerCase()}>
              <figcaption>{both ? p.alt : p.alt === 'After' ? 'Added' : 'Deleted'}</figcaption>
              <button
                type="button"
                className="picture"
                aria-label={`Open image: ${p.alt}`}
                onClick={() => open(i)}
              >
                <img src={p.src} alt={p.alt} />
              </button>
            </figure>
          ))}
        </div>
      ) : (
        <>
          <div
            className="image-stack"
            ref={box}
            style={{ '--amount': `${amount}%`, '--fade': amount / 100 } as React.CSSProperties}
            data-mode={mode}
          >
            <img src={before ? before.src : ''} alt="Before" />
            <img src={after ? after.src : ''} alt="After" />
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={amount}
            aria-label={mode === 'swipe' ? 'Swipe position' : 'Opacity'}
            onChange={(e) => setAmount(Number(e.target.value))}
          />
        </>
      )}
    </div>
  );
}
