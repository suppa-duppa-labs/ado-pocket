import { XIcon } from '@primer/octicons-react';
import { useEffect, useRef, useState } from 'react';
import type { Person, PrDetail } from '../../../shared/types';
import { useBranches, usePrAction, useRepos } from '../api';
import { PeopleSheet } from '../pr/Pickers';
import { useSpacePrefs } from '../prefs';
import { paths } from '../router';
import { useSpace } from '../space';
import { Avatar, Switch } from '../ui/bits';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';

export function BranchField({
  label,
  value,
  branches,
  onChange,
}: {
  label: string;
  value: string;
  branches: string[];
  onChange: (value: string) => void;
}) {
  const id = `branches-${label}`;
  return (
    <label className="field">
      <span>{label}</span>
      <input
        value={value}
        list={id}
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
      />
      <datalist id={id}>
        {branches.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>
    </label>
  );
}

export function EditPr({ pr, onClose }: { pr: PrDetail; onClose: () => void }) {
  const act = usePrAction(pr.id);
  const sheet = useRef<SheetHandle>(null);
  const branches = useBranches(pr.repo.id).data ?? [];
  const [title, setTitle] = useState(pr.title);
  const [description, setDescription] = useState(pr.description);
  const [target, setTarget] = useState(pr.target);
  const [busy, setBusy] = useState(false);
  const validTarget = target === pr.target || branches.includes(target);
  const save = async () => {
    setBusy(true);
    const change = {
      ...(title.trim() !== pr.title ? { title: title.trim() } : {}),
      ...(description !== pr.description ? { description } : {}),
      ...(target !== pr.target ? { target } : {}),
    };
    const done = Object.keys(change).length === 0 || (await act('PATCH', '', change)) !== undefined;
    setBusy(false);
    if (done) sheet.current?.close();
  };
  return (
    <Sheet
      ref={sheet}
      title="Edit pull request"
      size="large"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button primary"
          disabled={!title.trim() || !validTarget || busy}
          onClick={save}
        >
          Save
        </button>
      }
    >
      <label className="field">
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field grow">
        <span>Description</span>
        <textarea rows={12} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      {pr.status === 'active' && (
        <BranchField label="Target branch" value={target} branches={branches} onChange={setTarget} />
      )}
    </Sheet>
  );
}

export type NewPrSeed = { repoId?: string; source?: string; title?: string; target?: string };

export function NewPr({ seed, onClose }: { seed: NewPrSeed; onClose: () => void }) {
  const { call, queryClient, navigation } = useSpace();
  const sheet = useRef<SheetHandle>(null);
  const prefs = useSpacePrefs();
  const repos = useRepos().data ?? [];
  const [repoId, setRepoId] = useState(seed.repoId ?? '');
  const [source, setSource] = useState(seed.source ?? '');
  const [target, setTarget] = useState(seed.target ?? '');
  const [title, setTitle] = useState(seed.title ?? '');
  const [description, setDescription] = useState('');
  const [isDraft, setDraft] = useState(false);
  const [reviewers, setReviewers] = useState<Person[]>([]);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const branches = useBranches(repoId || null).data ?? [];
  const repo = repos.find((r) => r.id === repoId);

  useEffect(() => {
    const chosen = repos.filter((r) => prefs.repos.includes(r.id));
    const usual = chosen.length > 0 ? chosen : repos;
    if (!repoId && usual[0]) setRepoId(usual.find((r) => r.short === 'app')?.id ?? usual[0].id);
  }, [repoId, repos, prefs.repos]);
  useEffect(() => {
    if (repo && !target) setTarget(repo.defaultBranch);
  }, [repo, target]);

  const ready = branches.includes(source) && branches.includes(target) && source !== target && title.trim();
  const create = async () => {
    setBusy(true);
    try {
      const { id } = await call<{ id: number }>('POST', '/prs', {
        repoId,
        source,
        target,
        title: title.trim(),
        description,
        isDraft,
        reviewers: reviewers.map((r) => ({ id: r.id, isRequired: false })),
      });
      queryClient.invalidateQueries({ queryKey: ['prs'] });
      if (!sheet.current) return;
      sheet.current.close();
      navigation.navigate(paths.pr(id));
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet
      ref={sheet}
      title="New pull request"
      size="large"
      onClose={onClose}
      footer={
        <button type="button" className="button primary" disabled={!ready || busy} onClick={create}>
          Create
        </button>
      }
    >
      <label className="field">
        <span>Repository</span>
        <select
          value={repoId}
          onChange={(e) => {
            setRepoId(e.target.value);
            setSource('');
            setTarget('');
          }}
        >
          {repos.map((r) => (
            <option key={r.id} value={r.id}>
              {r.short}
            </option>
          ))}
        </select>
      </label>
      <div className="field-pair">
        <BranchField label="From" value={source} branches={branches} onChange={setSource} />
        <BranchField label="Into" value={target} branches={branches} onChange={setTarget} />
      </div>
      <label className="field">
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field grow">
        <span>Description</span>
        <textarea rows={8} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="rows">
        {reviewers.map((p) => (
          <div key={p.id} className="row">
            <Avatar person={p} />
            <span>{p.name}</span>
            <span className="spacer" />
            <button
              type="button"
              className="icon-button small"
              aria-label={`Remove ${p.name}`}
              onClick={() => setReviewers(reviewers.filter((r) => r.id !== p.id))}
            >
              <XIcon />
            </button>
          </div>
        ))}
        <button type="button" className="row link" onClick={() => setPicking(true)}>
          Add reviewer
        </button>
        <Switch label="Draft" checked={isDraft} onChange={setDraft} />
      </div>
      {picking && (
        <PeopleSheet
          exclude={reviewers}
          onClose={() => setPicking(false)}
          onPick={(p) => setReviewers([...reviewers, p])}
        />
      )}
    </Sheet>
  );
}
