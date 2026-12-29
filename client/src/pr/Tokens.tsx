import { memo } from 'react';
import type { Token } from '../../../shared/types';

/** Browsers leave an element without text out of what is copied, and with it the blank line. */
export const Tokens = memo(function Tokens({ tokens }: { tokens: Token[] }) {
  if (tokens.every(([text]) => !text)) return '\n';
  return tokens.map(([text, cls, changed], i) =>
    cls || changed ? (
      <span key={i} className={`${cls ? `t-${cls}` : ''}${changed ? ' changed' : ''}`}>
        {text}
      </span>
    ) : (
      text
    ),
  );
});
