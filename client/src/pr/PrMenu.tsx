import { KebabHorizontalIcon } from '@primer/octicons-react';
import type { PrDetail } from '../../../shared/types';
import { usePrAction } from '../api';
import { copyText } from '../plain';
import { Menu, type MenuItem } from '../ui/Menu';
import { toast } from '../ui/Toast';

export type PrDialog = 'edit' | 'merge' | 'review' | null;
type Props = {
  pr: PrDetail;
  onDialog: (d: PrDialog) => void;
  onNewFrom: (source: string, title: string) => void;
};

export function PrMenu({ pr, onDialog, onNewFrom }: Props) {
  const act = usePrAction(pr.id);
  const open = pr.status === 'active';
  const say = async (work: Promise<unknown>, done: string) => {
    if ((await work) !== undefined) toast.success(done);
  };
  const branch = async (kind: 'revert' | 'cherry-pick', onto: string) => {
    const result = await act<{ branch: string }>('POST', `/${kind}`, { onto });
    if (result) onNewFrom(result.branch, `${kind === 'revert' ? 'Revert' : 'Cherry-pick'} "${pr.title}"`);
  };
  const items: MenuItem[] = [
    ...(pr.canEdit ? [{ label: 'Edit', onSelect: () => onDialog('edit') }] : []),
    ...(open
      ? ([
          { label: 'Review', onSelect: () => onDialog('review') },
          ...(pr.canMerge
            ? [{ label: 'Merge', onSelect: () => onDialog('merge'), disabled: pr.isDraft }]
            : []),
        ] satisfies MenuItem[])
      : []),
    ...(open && pr.canEdit
      ? ([
          {
            label: pr.isDraft ? 'Publish' : 'Convert to draft',
            onSelect: () =>
              say(
                act('PATCH', '', { isDraft: !pr.isDraft }),
                pr.isDraft ? 'Published' : 'Converted to draft',
              ),
          },
          {
            label: 'Check for conflicts again',
            onSelect: () => say(act('POST', '/restart-merge'), 'Checking'),
          },
        ] satisfies MenuItem[])
      : []),
    ...(pr.status === 'completed' && pr.canMerge
      ? ([
          { label: 'Revert', onSelect: () => branch('revert', pr.target) },
          { label: 'Cherry-pick', onSelect: () => branch('cherry-pick', pr.repo.defaultBranch) },
        ] satisfies MenuItem[])
      : []),
    'divider',
    {
      label: 'Copy link',
      onSelect: () => copyText(pr.url).then(() => toast.success('Copied')),
    },
    { label: 'Open in Azure DevOps', onSelect: () => window.open(pr.url, '_blank', 'noreferrer') },
    ...(pr.status === 'completed' || !pr.canEdit
      ? []
      : ([
          'divider',
          open
            ? {
                label: 'Abandon',
                danger: true,
                onSelect: () => say(act('PATCH', '', { status: 'abandoned' }), 'Abandoned'),
              }
            : {
                label: 'Reactivate',
                onSelect: () => say(act('PATCH', '', { status: 'active' }), 'Reactivated'),
              },
        ] satisfies MenuItem[])),
  ];
  return (
    <Menu title="Pull request" items={items} className="icon-button" align="end">
      <KebabHorizontalIcon size={20} />
    </Menu>
  );
}
