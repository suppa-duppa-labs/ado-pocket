import type { Element } from 'hast';
import type { PhrasingContent, Root } from 'mdast';
import { memo, useMemo, useRef } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { useSession } from './api';
import { openPictures, pictureUrl } from './images';
import { paths } from './router';
import { Link } from './ui/Link';

const MENTION = /@<([0-9A-F-]{36})>/gi;
const REFERENCES = /(?<![\w&/])!(\d{3,})\b|(?<![\w&/])#(\d{3,})\b|\n/g;
const IMAGE_SIZE = /(!\[[^\]]*\]\([^)\s]+)\s+=\d*x\d*\)/g;

type Parent = { children: PhrasingContent[] };

function expandText(value: string, adoUrl: string): PhrasingContent[] {
  const out: PhrasingContent[] = [];
  let at = 0;
  for (const m of value.matchAll(REFERENCES)) {
    if (m.index > at) out.push({ type: 'text', value: value.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[1]) {
      out.push({ type: 'link', url: `/pr/${m[1]}`, children: [{ type: 'text', value: m[0] }] });
    } else if (m[2]) {
      const url = `${adoUrl}/_workitems/edit/${m[2]}`;
      out.push({ type: 'link', url, children: [{ type: 'text', value: m[0] }] });
    } else {
      out.push({ type: 'break' });
    }
  }
  if (at < value.length) out.push({ type: 'text', value: value.slice(at) });
  return out;
}

function references(adoUrl: string) {
  const visit = (node: Parent) => {
    node.children = node.children.flatMap((child): PhrasingContent[] => {
      if (child.type === 'text') return expandText(child.value, adoUrl);
      if ('children' in child && child.type !== 'link') visit(child as Parent);
      return [child];
    });
  };
  return (tree: Root) => visit(tree as unknown as Parent);
}

const onlyPictures = (node: Element | undefined) =>
  Boolean(node?.children.length) &&
  node?.children.every(
    (c) => (c.type === 'element' && c.tagName === 'img') || (c.type === 'text' && !c.value.trim()),
  );

const schema = {
  ...defaultSchema,
  attributes: { ...defaultSchema.attributes, img: ['src', 'alt', 'width', 'height'] },
};

const components: Components = {
  a({ node, href = '', children }) {
    if (onlyPictures(node)) return children;
    const internal = /^\/pr\/(\d+)$/.exec(href)?.[1] ?? /\/pullrequest\/(\d+)$/i.exec(href)?.[1];
    if (internal) {
      return (
        <Link to={paths.pr(Number(internal))} over>
          {children}
        </Link>
      );
    }
    return (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  },
  img({ src, alt = '' }) {
    const url = pictureUrl(String(src ?? ''));
    return (
      <button type="button" className="picture" aria-label={alt ? `Open image: ${alt}` : 'Open image'}>
        <img src={url} alt={alt} decoding="async" />
      </button>
    );
  },
  table({ children }) {
    return (
      <div className="table-scroll">
        <table>{children}</table>
      </div>
    );
  },
};

type Props = { text: string; mentions?: Record<string, string> };

const noMentions: Record<string, string> = {};

const columnOf = (el: globalThis.Element) => {
  const cell = el.closest('td');
  return cell?.closest('table')?.tHead?.rows[0]?.cells[cell.cellIndex]?.textContent?.trim();
};

export const Markdown = memo(function Markdown({ text, mentions = noMentions }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const adoUrl = useSession().data?.adoUrl ?? '';
  const source = useMemo(
    () =>
      text
        .replace(IMAGE_SIZE, '$1)')
        .replace(MENTION, (_, id: string) => `**@${mentions[id.toLowerCase()] ?? 'someone'}**`),
    [text, mentions],
  );
  const open = (e: React.MouseEvent) => {
    const button = (e.target as HTMLElement).closest('.picture');
    if (!button || !root.current) return;
    const all = root.current.closest('.conversation') ?? root.current;
    const buttons = [...all.querySelectorAll('.markdown .picture')];
    const pictures = buttons.map((b) => {
      const element = b.querySelector('img') as HTMLImageElement;
      return { src: element.src, alt: columnOf(b) || element.alt, element, row: b.closest('tr') };
    });
    openPictures(pictures, buttons.indexOf(button));
  };
  return (
    <div className="markdown" ref={root} onClick={open}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, [references, adoUrl]]}
        rehypePlugins={[rehypeRaw, [rehypeSanitize, schema]]}
        components={components}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
});
