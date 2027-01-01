import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "../src/index.js";

const client = new Client("https://one.example");
const account = {
  max_rc: 432000,
  rc_manabar: { current_mana: "1000", last_update_time: 5000 },
} as any;
const voter = {
  vesting_shares: "0.432000 VESTS",
  delegated_vesting_shares: "0.000000 VESTS",
  received_vesting_shares: "0.000000 VESTS",
  vesting_withdraw_rate: "0.000000 VESTS",
  to_withdraw: 0,
  withdrawn: 0,
  voting_manabar: { current_mana: 1000, last_update_time: 5000 },
} as any;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("mana at a given time", () => {
  it("projects RC and voting mana to atTimeSec", () => {
    expect(client.rc.calculateRCMana(account, 5100).current_mana).toBe(1100);
    expect(client.rc.calculateVPMana(voter, 5100).current_mana).toBe(1100);
  });

  it("returns the stored mana for times before the last update", () => {
    expect(client.rc.calculateRCMana(account, 0).current_mana).toBe(1000);
  });

  it("defaults to the local clock", () => {
    vi.spyOn(Date, "now").mockReturnValue(5_200_000);
    expect(client.rc.calculateRCMana(account).current_mana).toBe(1200);
    expect(client.rc.calculateVPMana(voter).current_mana).toBe(1200);
  });
});

describe("exact bigint RC mana", () => {
  it("preserves exact integer precision above Number.MAX_SAFE_INTEGER", () => {
    // 10^16 RC (> Number.MAX_SAFE_INTEGER = 9007199254740991)
    const hugeAccount = {
      account: "whale",
      max_rc: "43200000000000000", // 4.32e16 => regenerates exactly 100_000_000_000 RC/sec
      rc_manabar: {
        current_mana: "10000000000000001", // odd integer lost if coerced to Number
        last_update_time: 1000,
      },
      max_rc_creation_adjustment: "0.000 VESTS",
    } as any;

    const exact = client.rc.calculateRCManaExact(hugeAccount, 1003);
    expect(exact.max_mana).toBe(43200000000000000n);
    expect(exact.current_mana).toBe(10000300000000001n);
    expect(exact.percentage).toBe(2315);
  });

  it("clamps clock skew, bounds, and zero max_rc in exact mode", () => {
    const base = {
      account: "edge",
      max_rc: "1000000",
      max_rc_creation_adjustment: "0.000 VESTS",
    };

    expect(
      client.rc.calculateRCManaExact(
        { ...base, rc_manabar: { current_mana: "500000", last_update_time: 2000 } } as any,
        1500,
      ),
    ).toEqual({ current_mana: 500000n, max_mana: 1000000n, percentage: 5000 });

    expect(
      client.rc.calculateRCManaExact(
        { ...base, rc_manabar: { current_mana: "1500000", last_update_time: 2000 } } as any,
        2000,
      ),
    ).toEqual({ current_mana: 1000000n, max_mana: 1000000n, percentage: 10000 });

    expect(
      client.rc.calculateRCManaExact(
        { ...base, rc_manabar: { current_mana: "-50", last_update_time: 2000 } } as any,
        2000,
      ),
    ).toEqual({ current_mana: 0n, max_mana: 1000000n, percentage: 0 });

    expect(
      client.rc.calculateRCManaExact(
        {
          ...base,
          max_rc: "0",
          rc_manabar: { current_mana: "100", last_update_time: 2000 },
        } as any,
        2000,
      ),
    ).toEqual({ current_mana: 0n, max_mana: 0n, percentage: 0 });
  });

  it("computes exact RC delta between pre-tx and post-tx snapshots", () => {
    const before = {
      account: "whale",
      max_rc: "43200000000000000", // +100_000_000_000 RC/sec
      rc_manabar: {
        current_mana: "20000000000000007",
        last_update_time: 1000,
      },
      max_rc_creation_adjustment: "0.000 VESTS",
    } as any;

    // 6 seconds later: before regenerates +600_000_000_000 -> 20000600000000007,
    // and the tx spent exactly 123456789 RC.
    const after = {
      account: "whale",
      max_rc: "43200000000000000",
      rc_manabar: {
        current_mana: (20000600000000007n - 123456789n).toString(),
        last_update_time: 1006,
      },
      max_rc_creation_adjustment: "0.000 VESTS",
    } as any;

    expect(client.rc.calculateRCManaDelta(before, after)).toBe(123456789n);
  });
});
