import { memo } from 'react';
import type { Token } from '../../../shared/types';

export const Tokens = memo(function Tokens({ tokens }: { tokens: Token[] }) {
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
