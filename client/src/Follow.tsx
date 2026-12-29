import { BellFillIcon, BellIcon } from '@primer/octicons-react';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { PrDetail, RunDetail } from '../../shared/types';
import { isActive, useFollowing } from './api';
import { TurnOnNotifications } from './dialogs/TurnOnNotifications';
import { useEntrance } from './entrance';
import { useNotifications } from './notifications';
import { useSpace } from './space';
import { toast } from './ui/Toast';

type Props = { kind: 'run' | 'pr'; id: number; following: boolean; label: string; done: string };

function Follow({ kind, id, following, label, done }: Props) {
  const { call, history } = useSpace();
  const client = useQueryClient();
  const push = useNotifications(useEntrance().data?.pushKey);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const Icon = following ? BellFillIcon : BellIcon;

  const toggle = async () => {
    setBusy(true);
    try {
      const path = `/${kind}s/${id}/follow`;
      await call(following ? 'DELETE' : 'PUT', path);
      if (following) toast.success('No longer following', history.offer(path));
      else if (push.on || !push.ready) toast.success(done, history.offer(path));
      else if (push.supported) setAsking(true);
      else toast.success(`${done}. Notifications are off on this device`, history.offer(path));
    } catch (e) {
      toast.error((e as Error).message);
    }
    await client.invalidateQueries({ queryKey: [kind, id] });
    setBusy(false);
  };

  return (
    <>
      <button
        type="button"
        className="icon-button follow"
        aria-label={label}
        aria-pressed={following}
        title={label}
        disabled={busy}
        onClick={toggle}
      >
        <Icon size={20} />
      </button>
      {asking && <TurnOnNotifications change={push.change} onClose={() => setAsking(false)} />}
    </>
  );
}

export function FollowRun({ run }: { run: RunDetail }) {
  if (!isActive(run.state) && !run.following) return null;
  return (
    <Follow
      kind="run"
      id={run.id}
      following={run.following}
      label="Follow this run"
      done="Following this run"
    />
  );
}

export function FollowPr({ pr }: { pr: PrDetail }) {
  const { data } = useFollowing(pr.id);
  if (!data?.canFollow && !data?.following) return null;
  return (
    <Follow
      kind="pr"
      id={pr.id}
      following={data.following}
      label="Follow to production"
      done="Following to production"
    />
  );
}
