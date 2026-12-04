/**
 * M12: groups of subsections inside one account, only to see their total. A subsection is in at
 * most one group per account; spending money and Unassigned are never grouped.
 */

export const GROUP_NAME_MAX = 40;

export interface GroupableRow {
  subsectionId: string;
  cents: number;
  /** Spending money or Unassigned: never grouped, always listed last. */
  system: boolean;
}

export interface AccountGroup {
  id: string;
  name: string;
  position: number;
}

export type GroupedRow<R extends GroupableRow> =
  | { kind: 'group'; group: AccountGroup; totalCents: number; rows: R[] }
  | { kind: 'row'; row: R };

/**
 * Orders an account's rows for display: groups with money here (by position, then name), then
 * ungrouped subsections, then spending money and Unassigned. Rows keep their order within each
 * part. Groups with no rows here are left out. Every row appears exactly once.
 */
export function groupAccountRows<R extends GroupableRow>(
  rows: readonly R[],
  groups: readonly AccountGroup[],
  memberOf: ReadonlyMap<string, string>,
): GroupedRow<R>[] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const inGroup = new Map<string, R[]>();
  const loose: R[] = [];
  const system: R[] = [];
  for (const r of rows) {
    if (r.system) {
      system.push(r);
      continue;
    }
    const groupId = memberOf.get(r.subsectionId);
    if (groupId && byId.has(groupId)) {
      const list = inGroup.get(groupId) ?? [];
      list.push(r);
      inGroup.set(groupId, list);
    } else loose.push(r);
  }
  const ordered = [...groups].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const out: GroupedRow<R>[] = [];
  for (const g of ordered) {
    const list = inGroup.get(g.id);
    if (!list?.length) continue;
    out.push({ kind: 'group', group: g, totalCents: list.reduce((s, r) => s + r.cents, 0), rows: list });
  }
  for (const r of loose) out.push({ kind: 'row', row: r });
  for (const r of system) out.push({ kind: 'row', row: r });
  return out;
}

/** A group name: trimmed, inner spaces squeezed, 1 to 40 characters. */
export function parseGroupName(input: string): { ok: true; name: string } | { ok: false; error: string } {
  const name = input.trim().replace(/\s+/g, ' ');
  if (!name) return { ok: false, error: 'Give the group a name' };
  if (name.length > GROUP_NAME_MAX) return { ok: false, error: `Use ${GROUP_NAME_MAX} characters or fewer` };
  return { ok: true, name };
}
