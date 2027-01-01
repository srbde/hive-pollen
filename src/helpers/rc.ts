/* tslint:disable:no-string-literal */

import { Account } from "../chain/account.js";
import { getVests } from "../chain/misc.js";
import { ExactManabar, Manabar, RCAccount, RCParams, RCPool } from "../chain/rc.js";
import { Client } from "./../client.js";

const RC_REGEN_SECONDS = 432000n;

function toBigInt(value: bigint | number | string): bigint {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value === "number") {
    return BigInt(Math.trunc(value));
  }
  return BigInt(value.trim());
}

/**
 * Helper for Hive Resource Credit and voting mana calculations.
 *
 * @remarks
 * `RCAPI` reads `rc_api` data and converts Hive manabar state into current
 * mana and percentage values. RC mana controls transaction capacity, while
 * voting mana controls curation influence; both regenerate over Hive's
 * five-day manabar window.
 *
 * @example
 * ```ts
 * const rc = await client.rc.getRCMana('srbde')
 * const vp = await client.rc.getVPMana('srbde')
 *
 * console.log(rc.percentage / 100, vp.percentage / 100)
 * ```
 */
export class RCAPI {
  /**
   * Creates an RC helper bound to a client.
   *
   * @param client - Client used to call `rc_api` and condenser account data.
   */
  constructor(readonly client: Client) {}

  /**
   * Sends a raw `rc_api` call through the parent client.
   *
   * @param method - RC API method name.
   * @param params - Named parameter object accepted by the method.
   * @returns The decoded RPC result.
   *
   * @throws RPCError
   * Thrown when the active RPC node does not expose `rc_api` or rejects the
   * request.
   *
   * @example
   * ```ts
   * const result = await client.rc.call('find_rc_accounts', {
   *   accounts: ['srbde']
   * })
   * ```
   */
  public call<T = unknown>(method: string, params?: unknown) {
    return this.client.call<T>("rc_api", method, params);
  }

  /**
   * Fetches RC account records for one or more usernames.
   *
   * @param usernames - Account names to inspect.
   * @returns RC account records including max RC and current RC manabar state.
   *
   * @throws RPCError
   * Thrown when the node cannot serve `find_rc_accounts`.
   *
   * @example
   * ```ts
   * const [rcAccount] = await client.rc.findRCAccounts(['srbde'])
   * console.log(rcAccount.max_rc)
   * ```
   *
   * Unknown entries are left out without an error; see {@link notReturned}.
   */
  public async findRCAccounts(usernames: string[]): Promise<RCAccount[]> {
    const res = await this.call<{ rc_accounts: RCAccount[] }>("find_rc_accounts", {
      accounts: usernames,
    });
    return res.rc_accounts;
  }

  /**
   * Fetches global RC resource parameters.
   *
   * @returns Chain-wide coefficients used to price CPU, state bytes, history,
   * execution time, and market bandwidth.
   *
   * @throws RPCError
   * Thrown when the node cannot serve `get_resource_params`.
   *
   * @example
   * ```ts
   * const params = await client.rc.getResourceParams()
   * console.log(params.resource_params)
   * ```
   */
  public async getResourceParams(): Promise<RCParams> {
    const res = await this.call<{ resource_params: RCParams }>("get_resource_params", {});
    return res.resource_params;
  }

  /**
   * Fetches the current RC resource pool.
   *
   * @returns Current pool levels for the chain's RC resource classes.
   *
   * @throws RPCError
   * Thrown when the node cannot serve `get_resource_pool`.
   *
   * @example
   * ```ts
   * const pool = await client.rc.getResourcePool()
   * console.log(pool.resource_pool)
   * ```
   */
  public async getResourcePool(): Promise<RCPool> {
    const res = await this.call<{ resource_pool: RCPool }>("get_resource_pool", {});
    return res.resource_pool;
  }

  /**
   * Fetches and calculates current RC mana for an account.
   *
   * @param username - Account name to inspect.
   * @returns Manabar values with current mana, maximum mana, and percentage in
   * hundredths of a percent.
   *
   * @remarks
   * The calculation projects regeneration from the account's last RC manabar
   * update to the current wall-clock time.
   *
   * @throws RPCError
   * Thrown when RC account lookup fails.
   *
   * @example
   * ```ts
   * const mana = await client.rc.getRCMana('srbde')
   * console.log(`${mana.percentage / 100}% RC`)
   * ```
   */
  public async getRCMana(username: string): Promise<Manabar> {
    const accounts = await this.findRCAccounts([username]);
    if (!accounts || accounts.length === 0) {
      throw new Error(`Account not found: ${username}`);
    }
    return this.calculateRCMana(accounts[0]);
  }

  /**
   * Fetches and calculates current voting mana for an account.
   *
   * @param username - Account name to inspect.
   * @returns Voting manabar values with current mana, maximum mana, and
   * percentage in hundredths of a percent.
   *
   * @remarks
   * Maximum voting mana is derived from vesting shares, then regenerated across
   * Hive's five-day voting manabar window.
   *
   * @throws RPCError
   * Thrown when account lookup fails.
   *
   * @example
   * ```ts
   * const mana = await client.rc.getVPMana('srbde')
   * console.log(`${mana.percentage / 100}% voting mana`)
   * ```
   */
  public async getVPMana(username: string): Promise<Manabar> {
    const accounts = await this.client.call<Account[]>("condenser_api", "get_accounts", [
      [username],
    ]);
    if (!accounts || accounts.length === 0) {
      throw new Error(`Account not found: ${username}`);
    }
    return this.calculateVPMana(accounts[0]);
  }

  /**
   * Calculates current RC mana from an RC account record.
   *
   * @param rc_account - Account record returned by {@link findRCAccounts}.
   * @param atTimeSec - Unix time in seconds to project to. Defaults to the local
   * clock. Pass a chain time to avoid local clock skew. A time before the
   * manabar's last update returns the stored mana.
   * @returns Projected manabar state at that time.
   *
   * @remarks
   * Uses JavaScript `number` values. For accounts whose RC exceeds
   * `Number.MAX_SAFE_INTEGER` (~9.007P RC) or exact per-transaction RC
   * accounting, use {@link calculateRCManaExact} or
   * {@link calculateRCManaDelta}.
   *
   * @example
   * ```ts
   * const [rcAccount] = await client.rc.findRCAccounts(['srbde'])
   * const mana = client.rc.calculateRCMana(rcAccount)
   * ```
   */
  public calculateRCMana(rc_account: RCAccount, atTimeSec?: number): Manabar {
    return this._calculateManabar(Number(rc_account.max_rc), rc_account.rc_manabar, atTimeSec);
  }

  /**
   * Calculates exact-integer RC mana using `bigint` arithmetic.
   *
   * @param rc_account - Account record returned by {@link findRCAccounts}.
   * @param atTimeSec - Unix time in seconds to project to. Defaults to the local
   * clock (floored to whole seconds, matching Hive's integer-second manabar).
   * @returns Projected manabar state with `bigint` mana values and percentage
   * in hundredths of a percent.
   *
   * @remarks
   * Preserves exact integer precision above `Number.MAX_SAFE_INTEGER` and
   * matches Hive's integer-division regeneration (`(delta * max_rc) / 432000`).
   *
   * @example
   * ```ts
   * const [rcAccount] = await client.rc.findRCAccounts(['srbde'])
   * const exact = client.rc.calculateRCManaExact(rcAccount, rcAccount.rc_manabar.last_update_time)
   * ```
   */
  public calculateRCManaExact(
    rc_account: RCAccount,
    atTimeSec: number = Math.floor(Date.now() / 1000),
  ): ExactManabar {
    const max_mana = toBigInt(rc_account.max_rc);
    if (max_mana <= 0n) {
      return { current_mana: 0n, max_mana: 0n, percentage: 0 };
    }

    const stored = toBigInt(rc_account.rc_manabar.current_mana);
    const lastUpdate = Math.trunc(Number(rc_account.rc_manabar.last_update_time));
    const targetSec = Math.floor(atTimeSec);
    const delta = BigInt(Math.max(0, targetSec - lastUpdate));

    const regenerated = stored + (delta * max_mana) / RC_REGEN_SECONDS;
    const current_mana = regenerated < 0n ? 0n : regenerated > max_mana ? max_mana : regenerated;
    const percentage = Number((current_mana * 10000n + max_mana / 2n) / max_mana);

    return {
      current_mana,
      max_mana,
      percentage: Math.min(10000, Math.max(0, percentage)),
    };
  }

  /**
   * Computes exact RC mana spent between a pre-transaction and post-transaction
   * `findRCAccounts` snapshot.
   *
   * @param before - RC account snapshot captured before broadcasting.
   * @param after - RC account snapshot captured after the transaction applied.
   * @returns Exact RC spent as a `bigint` (positive when RC was consumed).
   *
   * @remarks
   * Projects `before` to `after.rc_manabar.last_update_time` using `bigint`
   * arithmetic, avoiding both local wall-clock skew and IEEE-754 precision loss.
   *
   * The result is the net change in mana. It equals RC spent only if nothing
   * else changed the account's RC between the snapshots: another transaction,
   * or a change to `max_rc` such as an RC delegation or a power up or down.
   */
  public calculateRCManaDelta(before: RCAccount, after: RCAccount): bigint {
    const projectedBefore = this.calculateRCManaExact(
      before,
      Number(after.rc_manabar.last_update_time),
    );
    const afterMana = toBigInt(after.rc_manabar.current_mana);
    return projectedBefore.current_mana - afterMana;
  }

  /**
   * Calculates current voting mana from a condenser account record.
   *
   * @param account - Account object containing vesting shares and voting
   * manabar state.
   * @param atTimeSec - Unix time in seconds to project to. Defaults to the local
   * clock.
   * @returns Projected voting manabar state at that time.
   *
   * @example
   * ```ts
   * const [account] = await client.database.getAccounts(['srbde'])
   * const mana = client.rc.calculateVPMana(account)
   * ```
   */
  public calculateVPMana(account: Account, atTimeSec?: number): Manabar {
    const max_mana: number = getVests(account) * Math.pow(10, 6);
    return this._calculateManabar(max_mana, account.voting_manabar, atTimeSec);
  }

  /**
   * Internal convenience method to reduce redundant code
   */
  private _calculateManabar(
    max_mana: number,
    { current_mana, last_update_time }: { current_mana: any; last_update_time: any },
    atTimeSec: number = Date.now() / 1000,
  ): Manabar {
    const delta: number = Math.max(0, atTimeSec - Number(last_update_time));
    const regenerated = Number(current_mana) + (delta * max_mana) / 432000;
    current_mana = max_mana > 0 ? Math.min(max_mana, Math.max(0, regenerated)) : 0;
    let percentage: number = Math.round((current_mana / max_mana) * 10000);

    if (!isFinite(percentage) || percentage < 0) {
      percentage = 0;
    } else if (percentage > 10000) {
      percentage = 10000;
    }

    return { current_mana, max_mana, percentage };
  }
}
