import { describe, it, beforeAll, beforeEach, afterAll, afterEach, expect, vi } from "vitest";
import assert from "assert";

import { Client, Asset, Transaction, PrivateKey } from "../src/index.js";
import { getTestnetAccounts, randomString, agent, TEST_NODE } from "./_common.js";

describe("rc_api", function () {
  const client = Client.testnet({ agent });
  let serverConfig: { [key: string]: boolean | string | number };
  const liveClient = new Client(TEST_NODE, { agent });

  let acc: { username: string; posting: string; active: string };
  /*beforeAll(async function () {
        [acc] = await getTestnetAccounts()
    })*/

  // _calculateManabar max_mana: number, { current_mana, last_update_time }

  it("calculateVPMana", function () {
    let account: any = {
      name: "therealwolf",
      voting_manabar: {
        current_mana: 130168665536029,
        last_update_time: Date.now() / 1000,
      },
      vesting_shares: "80241942 VESTS",
      delegated_vesting_shares: "60666472 VESTS",
      received_vesting_shares: "191002659 VESTS",
      vesting_withdraw_rate: 0,
      to_withdraw: 0,
      withdrawn: 0,
    };

    let bar = client.rc.calculateVPMana(account);
    assert.equal(bar.percentage, 6181);
    account.voting_manabar.last_update_time = 1537064449;
    bar = client.rc.calculateVPMana(account);
    assert.equal(bar.percentage, 10000);
  });

  it("calculateRCMana", function () {
    let rc_account = {
      account: "therealwolf",
      rc_manabar: {
        current_mana: "100000",
        last_update_time: 1537064449,
      },
      max_rc_creation_adjustment: {
        amount: "500",
        precision: 3,
        nai: "@@000000021",
      },
      max_rc: "1000000",
    };

    let bar = client.rc.calculateRCMana(rc_account);
    assert.equal(bar.percentage, 10000);
    rc_account.rc_manabar.last_update_time = Date.now() / 1000;
    bar = client.rc.calculateRCMana(rc_account);
    assert(bar.percentage >= 1000 && bar.percentage < 1100);
  });

  it("getRCMana and getVPMana throw Account not found on empty RPC results", async function () {
    const testClient = new Client("https://api.hive.blog", { timeout: 5000 });
    const mockFetch = vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      const result = parsed.method === "rc_api.find_rc_accounts" ? { rc_accounts: [] } : [];
      return Promise.resolve(
        new Response(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result }), { status: 200 }),
      );
    });

    try {
      await expect(testClient.rc.getRCMana("nonexistent-user")).rejects.toThrow(
        "Account not found: nonexistent-user",
      );
      await expect(testClient.rc.getVPMana("nonexistent-user")).rejects.toThrow(
        "Account not found: nonexistent-user",
      );
    } finally {
      mockFetch.mockRestore();
    }
  });

  it("clamps clock skew and current_mana to [0, max_mana] in manabar calculations", function () {
    const futureTime = Math.floor(Date.now() / 1000) + 3600;

    // Future last_update_time must not produce negative regeneration
    const skewRc = client.rc.calculateRCMana({
      account: "skew",
      rc_manabar: { current_mana: "500000", last_update_time: futureTime },
      max_rc_creation_adjustment: { amount: "0", precision: 3, nai: "@@000000021" },
      max_rc: "1000000",
    });
    assert.equal(skewRc.current_mana, 500000);
    assert.equal(skewRc.max_mana, 1000000);
    assert.equal(skewRc.percentage, 5000);

    // Over-full current_mana must clamp to max_mana
    const cappedRc = client.rc.calculateRCMana({
      account: "capped",
      rc_manabar: { current_mana: "1500000", last_update_time: futureTime },
      max_rc_creation_adjustment: { amount: "0", precision: 3, nai: "@@000000021" },
      max_rc: "1000000",
    });
    assert.equal(cappedRc.current_mana, 1000000);
    assert.equal(cappedRc.percentage, 10000);

    // Negative current_mana must clamp to 0
    const negativeRc = client.rc.calculateRCMana({
      account: "negative",
      rc_manabar: { current_mana: "-500", last_update_time: futureTime },
      max_rc_creation_adjustment: { amount: "0", precision: 3, nai: "@@000000021" },
      max_rc: "1000000",
    });
    assert.equal(negativeRc.current_mana, 0);
    assert.equal(negativeRc.percentage, 0);

    // Zero max_mana clamps current_mana and percentage to 0
    const zeroMaxRc = client.rc.calculateRCMana({
      account: "zero",
      rc_manabar: { current_mana: "100", last_update_time: futureTime },
      max_rc_creation_adjustment: { amount: "0", precision: 3, nai: "@@000000021" },
      max_rc: "0",
    });
    assert.equal(zeroMaxRc.current_mana, 0);
    assert.equal(zeroMaxRc.percentage, 0);

    // VP manabar also clamps future clock skew and upper bound
    const skewVp = client.rc.calculateVPMana({
      name: "skewvp",
      voting_manabar: { current_mana: 50_000_000, last_update_time: futureTime },
      vesting_shares: "100.000000 VESTS",
      delegated_vesting_shares: "0.000000 VESTS",
      received_vesting_shares: "0.000000 VESTS",
      vesting_withdraw_rate: "0.000000 VESTS",
      to_withdraw: 0,
      withdrawn: 0,
    } as any);
    assert.equal(skewVp.current_mana, 50_000_000);
    assert.equal(skewVp.max_mana, 100_000_000);
    assert.equal(skewVp.percentage, 5000);
  });

  it("supports explicit atTimeSec in calculateRCMana and calculateVPMana without wall-clock skew", function () {
    const tBlock = 1_700_000_000;
    const rcAccount = {
      account: "deterministic",
      rc_manabar: { current_mana: "216000", last_update_time: tBlock - 3 },
      max_rc_creation_adjustment: { amount: "0", precision: 3, nai: "@@000000021" },
      max_rc: "432000",
    };

    // Exact evaluation at T_block (delta = 3s -> +3 mana)
    const atBlock = client.rc.calculateRCMana(rcAccount, tBlock);
    assert.equal(atBlock.current_mana, 216003);
    assert.equal(atBlock.max_mana, 432000);
    assert.equal(atBlock.percentage, 5000);

    // Exact evaluation at last_update_time (delta = 0)
    const atLastUpdate = client.rc.calculateRCMana(rcAccount, tBlock - 3);
    assert.equal(atLastUpdate.current_mana, 216000);

    // Earlier atTimeSec clamps delta to 0
    const beforeLastUpdate = client.rc.calculateRCMana(rcAccount, tBlock - 100);
    assert.equal(beforeLastUpdate.current_mana, 216000);

    // Half regeneration window (+216000s -> full 432000 mana)
    const atFull = client.rc.calculateRCMana(rcAccount, tBlock - 3 + 216000);
    assert.equal(atFull.current_mana, 432000);
    assert.equal(atFull.percentage, 10000);

    // calculateVPMana also honors atTimeSec
    const vpAccount: any = {
      name: "deterministic-vp",
      voting_manabar: { current_mana: 50_000_000, last_update_time: tBlock - 3 },
      vesting_shares: "100.000000 VESTS",
      delegated_vesting_shares: "0.000000 VESTS",
      received_vesting_shares: "0.000000 VESTS",
      vesting_withdraw_rate: "0.000000 VESTS",
      to_withdraw: 0,
      withdrawn: 0,
    };
    const vpHalfWindow = client.rc.calculateVPMana(vpAccount, tBlock - 3 + 216000);
    assert.equal(vpHalfWindow.current_mana, 100_000_000);
    assert.equal(vpHalfWindow.percentage, 10000);
  });
});
