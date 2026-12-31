import { useId, useRef, useState } from 'react';
import { inRepos } from '../../../shared/search';
import type { GitRef, Parameter } from '../../../shared/types';
import { useBranches, useParameters, usePipelines, useRepos, useTags } from '../api';
import { BranchField } from '../dialogs/PrForms';
import { useSpacePrefs } from '../prefs';
import { paths } from '../router';
import { useSpace } from '../space';
import { Bones, Failure, Switch } from '../ui/bits';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';

export type RunSeed = { pipeline?: number; ref?: GitRef; parameters?: Record<string, string> };

export function NewRun({ seed, onClose }: { seed: RunSeed; onClose: () => void }) {
  const { call, queryClient, navigation } = useSpace();
  const sheet = useRef<SheetHandle>(null);
  const { repos } = useSpacePrefs();
  const known = usePipelines().data ?? [];
  const pipelines = known.filter((p) => p.canRun && (inRepos(repos, p.repoId) || p.id === seed.pipeline));
  const [picked, setPicked] = useState(seed.pipeline);
  const [refName, setRefName] = useState(seed.ref?.name);
  const [values, setValues] = useState(seed.parameters ?? {});
  const [busy, setBusy] = useState(false);

  const pipeline = pipelines.find((p) => p.id === picked) ?? pipelines[0];
  const repoId = pipeline?.repoId ?? null;
  const branches = useBranches(repoId).data ?? [];
  const tags = useTags(repoId).data ?? [];
  const home = useRepos().data?.find((r) => r.id === repoId)?.defaultBranch;
  const name = refName ?? home ?? '';
  const ref: GitRef | null = branches.includes(name)
    ? { name, tag: false }
    : tags.includes(name)
      ? { name, tag: true }
      : null;
  const query = useParameters(pipeline?.id ?? null, ref);
  const parameters = ref ? query.data : [];
  const entered = ({ name, initial, kind }: Parameter) => {
    const value = values[name] ?? initial;
    return kind === 'boolean' ? value.toLowerCase() : value;
  };

  const start = async () => {
    if (!pipeline || !parameters) return;
    setBusy(true);
    const changed = parameters.filter((p) => entered(p) !== p.initial).map((p) => [p.name, entered(p)]);
    try {
      const { id } = await call<{ id: number }>('POST', `/pipelines/${pipeline.id}/runs`, {
        ref,
        parameters: Object.fromEntries(changed),
      });
      queryClient.invalidateQueries({ queryKey: ['runs'] });
      if (!sheet.current) return;
      sheet.current.close();
      navigation.navigate(paths.run(id), { arrived: navigation.snapshot().route.pr !== null });
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <Sheet
      ref={sheet}
      title="Run pipeline"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="button primary"
          disabled={!ref || !query.data || busy}
          onClick={start}
        >
          <span className="ellipsis">{ref ? `Run on ${ref.name}` : 'Run'}</span>
        </button>
      }
    >
      <label className="field">
        <span>Pipeline</span>
        <select
          value={pipeline?.id ?? ''}
          onChange={(e) => {
            setPicked(Number(e.target.value));
            setRefName(undefined);
            setValues({});
          }}
        >
          {pipelines.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <BranchField
        label="Branch or tag"
        value={name}
        branches={[...branches, ...tags]}
        onChange={setRefName}
      />
      {ref && query.isError && <Failure error={query.error} onRetry={query.refetch} />}
      {ref && query.isPending && <Bones rows={3} />}
      {parameters?.map((p) => (
        <ParameterField
          key={p.name}
          parameter={p}
          value={entered(p)}
          onChange={(value) => setValues({ ...values, [p.name]: value })}
        />
      ))}
    </Sheet>
  );
}

type FieldProps = { parameter: Parameter; value: string; onChange: (value: string) => void };

function ParameterField({ parameter: { label, kind, choices }, value, onChange }: FieldProps) {
  const id = useId();
  if (kind === 'boolean') {
    return (
      <div className="rows">
        <Switch label={label} checked={value === 'true'} onChange={(on) => onChange(String(on))} />
      </div>
    );
  }
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      {kind === 'choice' ? (
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
          {choices.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          value={value}
          inputMode={kind === 'number' ? 'decimal' : 'text'}
          autoCapitalize="off"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}
