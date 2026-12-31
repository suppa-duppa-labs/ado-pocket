import { KeyIcon, PersonIcon, PlusIcon } from '@primer/octicons-react';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { matches } from '../../../shared/search';
import type { AzureOrganization, NewSpace, Space } from '../../../shared/types';
import { call, entranceClient, refreshEntrance, useEntrance } from '../entrance';
import { Search } from '../ListFrame';
import { Front } from '../SignIn';
import { showSpace } from '../SpaceSwitch';
import { useMicrosoft } from '../signing-in';
import { Bones, Failure } from '../ui/bits';
import { dismissSheets, Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { AccountIcon, accountName, MicrosoftSheet, TokenSheet } from './Accounts';

const FILTERED_FROM = 9;

type Step = { at: 'accounts' } | { at: 'microsoft' } | { at: 'token' } | { at: 'projects'; account: string };

/** From an account to one of its projects. */
export function AddSpace({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<Step>({ at: 'accounts' });
  const accounts = useEntrance().data?.accounts ?? [];
  const toProjects = (account: string) => {
    refreshEntrance();
    setStep({ at: 'projects', account });
  };
  const microsoft = useMicrosoft({ call, path: '/accounts/sign-in', onDone: toProjects });
  const signIn = (who?: Parameters<typeof microsoft.start>[0]) => {
    setStep({ at: 'microsoft' });
    microsoft.start(who);
  };
  const back = () => {
    microsoft.giveUp();
    setStep({ at: 'accounts' });
  };
  const close = () => {
    microsoft.giveUp();
    onClose();
  };
  if (step.at === 'token') return <TokenSheet onBack={back} onClose={close} onDone={toProjects} />;
  if (step.at === 'microsoft')
    return <MicrosoftSheet microsoft={microsoft} onBack={back} onAgain={() => signIn()} onClose={close} />;
  if (step.at === 'projects')
    return <ProjectsSheet account={step.account} onBack={back} onClose={close} onSignIn={signIn} />;
  return (
    <Sheet title="Add space" onClose={close}>
      {accounts.length > 0 && (
        <div className="rows">
          {accounts.map((account) => (
            <button
              key={account.id}
              type="button"
              className="row"
              onClick={() =>
                account.azure === 'expired' && account.kind === 'microsoft'
                  ? signIn({ account: account.id })
                  : toProjects(account.id)
              }
            >
              <AccountIcon account={account} />
              <span className="ellipsis">{accountName(account)}</span>
              {account.azure === 'expired' && <span className="row-end tone-warn">Sign-in expired</span>}
            </button>
          ))}
        </div>
      )}
      <div className="rows">
        <button type="button" className="row link" onClick={() => signIn()}>
          <PersonIcon />
          Sign in with Microsoft
        </button>
        <button type="button" className="row link" onClick={() => setStep({ at: 'token' })}>
          <KeyIcon />
          Use an access token
        </button>
      </div>
    </Sheet>
  );
}

type ProjectsProps = {
  account: string;
  onBack: () => void;
  onClose: () => void;
  onSignIn: (who: { account: string; tenant: string | null }) => void;
};

function ProjectsSheet({ account, onBack, onClose, onSignIn }: ProjectsProps) {
  const entrance = useEntrance().data;
  const sheet = useRef<SheetHandle>(null);
  const kind = entrance?.accounts.find((a) => a.id === account)?.kind;
  const [text, setText] = useState('');
  const [named, setNamed] = useState('');
  const [busy, setBusy] = useState(false);
  const own = useOrganizations(account, '');
  const other = useOrganizations(account, named);
  const all = [...(own.data ?? [])];
  for (const found of other.data ?? []) if (!all.some((o) => o.name === found.name)) all.push(found);
  const has = (organization: string, project: string) =>
    entrance?.spaces.some(
      (s) => s.account === account && s.organization === organization && s.project === project,
    );
  const add = async (space: NewSpace) => {
    setBusy(true);
    try {
      const added = await call<Space>('POST', '/spaces', space);
      await refreshEntrance();
      if (!sheet.current) return;
      dismissSheets();
      showSpace(added);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };
  const count = all.reduce((sum, o) => sum + o.projects.length, 0);
  return (
    <Sheet
      ref={sheet}
      title="Choose a project"
      onClose={onClose}
      footer={
        <button type="button" className="button" onClick={onBack}>
          Back
        </button>
      }
    >
      {count >= FILTERED_FROM && <Search name="Projects" text={text} onText={setText} />}
      {own.isPending && <Bones rows={8} />}
      {own.isError && <Failure error={own.error} onRetry={own.refetch} />}
      {all.map((o) => (
        <section key={o.name} className="projects">
          <h3>{o.name}</h3>
          <div className="rows">
            {o.signIn && (
              <button
                type="button"
                className="row link"
                onClick={() => onSignIn({ account, tenant: o.tenant })}
              >
                <PersonIcon />
                Sign in
              </button>
            )}
            {o.projects
              .filter((p) => matches(text, p.name, o.name))
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="row"
                  disabled={busy || has(o.name, p.name)}
                  onClick={() => add({ account, organization: o.name, project: p.id })}
                >
                  <span className="ellipsis">{p.name}</span>
                </button>
              ))}
          </div>
        </section>
      ))}
      {kind === 'microsoft' && !own.isPending && (
        <OtherOrganization
          busy={named !== '' && other.isFetching}
          error={named === '' ? '' : (other.error?.message ?? '')}
          onNamed={setNamed}
        />
      )}
    </Sheet>
  );
}

const useOrganizations = (account: string, named: string) =>
  useQuery(
    {
      queryKey: ['organizations', account, named],
      queryFn: () =>
        call<AzureOrganization[]>(
          'GET',
          `/accounts/${account}/organizations${named ? `?named=${encodeURIComponent(named)}` : ''}`,
        ),
      gcTime: 0,
      retry: false,
    },
    entranceClient,
  );

type OtherProps = { busy: boolean; error: string; onNamed: (name: string) => void };

/** Azure DevOps does not list every organization that an account can open. */
function OtherOrganization({ busy, error, onNamed }: OtherProps) {
  const [text, setText] = useState('');
  return (
    <form
      className="ask"
      onSubmit={(e) => {
        e.preventDefault();
        onNamed(text.trim());
      }}
    >
      <label className="field">
        <span>Another organization</span>
        <span className="field-row">
          <input
            value={text}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="button" disabled={!text.trim() || busy}>
            Find
          </button>
        </span>
      </label>
      {error && (
        <p className="tone-bad" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

export function NoSpace({ manages }: { manages: boolean }) {
  const [adding, setAdding] = useState(false);
  return (
    <Front title={manages ? 'ADO Pocket' : 'Add a space in the app on your Mac'}>
      {manages && (
        <button type="button" className="button primary big" onClick={() => setAdding(true)}>
          <PlusIcon /> Add space
        </button>
      )}
      {adding && <AddSpace onClose={() => setAdding(false)} />}
    </Front>
  );
}
