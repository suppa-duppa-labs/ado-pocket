import { identities } from '../ado/api';
import type { RawIdentity } from '../ado/raw';
import type { RawWorkItem } from './ado';
import { isIdentity, quoted } from './map';

const nameIn = ({ displayName, uniqueName }: Omit<RawIdentity, 'id'>) =>
  quoted(uniqueName ? `${displayName} <${uniqueName}>` : displayName);

/** How queries name people. Several can have the same name, so theirs comes with the one that is unique. */
export function createNames() {
  const known = new Map([
    ['', "''"],
    ['me', '@me'],
  ]);
  return {
    learn(items: RawWorkItem[]) {
      for (const { fields } of items) {
        const holder = fields['System.AssignedTo'];
        if (isIdentity(holder)) known.set(holder.id, nameIn(holder));
      }
    },
    /** Null when someone cannot be named; an empty id stands for nobody, and `me` for the user. */
    async of(people: string[]): Promise<string[] | null> {
      const unknown = people.filter((id) => !known.has(id));
      if (unknown.length > 0)
        for (const found of await identities(unknown).catch(() => [])) known.set(found.id, nameIn(found));
      const found = people.flatMap((id) => known.get(id) ?? []);
      return found.length === people.length ? found : null;
    },
  };
}
