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
