import type { AnchorHTMLAttributes } from 'react';
import { navigate } from '../router';

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string; over?: boolean };

export function Link({ to, over, children, ...rest }: Props) {
  return (
    <a
      {...rest}
      href={to}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        navigate(to, { over });
      }}
    >
      {children}
    </a>
  );
}
