/**
 * @file Hints about how much of a result you have.
 *
 * A node rarely says when a list is cut short. These helpers state what can be
 * known from the result itself, for tooltips and "load more" controls.
 */

export interface PageHint {
  /** Rows returned. */
  received: number;
  /** True when the page is full, so there may be more rows. */
  mayHaveMore: boolean;
  /** Short text suitable for a tooltip. */
  hint: string;
}

/**
 * Describes a capped read such as `getVestingDelegations` or `listProposals`.
 *
 * @param rows - The rows the call returned.
 * @param limit - The limit the call asked for.
 *
 * @remarks
 * `mayHaveMore: false` means the node returned fewer rows than asked. That
 * usually marks the end, but a node that caps pages below `limit` looks the
 * same, so it is not a promise that the list is complete.
 *
 * @example
 * ```ts
 * const rows = await client.database.getVestingDelegations('alice', '', 1000)
 * console.log(pageHint(rows, 1000).hint)
 * ```
 */
export function pageHint(rows: readonly unknown[], limit: number): PageHint {
  const received = rows.length;
  const mayHaveMore = received > 0 && received >= limit;
  const hint = mayHaveMore
    ? `Showing ${received}; there may be more`
    : `Showing ${received} (asked for up to ${limit})`;
  return { received, mayHaveMore, hint };
}

/**
 * Lists the requested items that a lookup did not return. `getAccounts`,
 * `findRCAccounts` and `findProposals` leave unknown entries out silently.
 *
 * @remarks
 * This covers well-formed requests only. An account name longer than 16
 * characters is not reported as missing: the node rejects the whole
 * `getAccounts` call, so check names from user input first.
 *
 * @example
 * ```ts
 * const accounts = await client.database.getAccounts(names)
 * const missing = notReturned(names, accounts, (a) => a.name)
 * ```
 */
export function notReturned<K, T>(
  requested: readonly K[],
  results: readonly (T | null | undefined)[],
  keyOf: (result: T) => K,
): K[] {
  const found = new Set<K>();
  for (const result of results) {
    if (result !== null && result !== undefined) found.add(keyOf(result));
  }
  return requested.filter((key) => !found.has(key));
}

export interface HistoryHint {
  /** Lowest history index returned, or `null` if the page is empty. */
  oldestIndex: number | null;
  /**
   * Whether entries older than this page exist. `null` when the page is empty,
   * which happens when a filter matches nothing in the range searched.
   */
  hasEarlier: boolean | null;
}

/**
 * Describes a `getAccountHistory` page. History is numbered from 0, so this is
 * certain rather than a guess. With an operation filter, the earlier entries may
 * not match it.
 */
export function historyHint(entries: readonly (readonly [number, unknown])[]): HistoryHint {
  if (entries.length === 0) {
    return { oldestIndex: null, hasEarlier: null };
  }
  const oldestIndex = entries.reduce((min, [index]) => Math.min(min, index), Infinity);
  return { oldestIndex, hasEarlier: oldestIndex > 0 };
}
