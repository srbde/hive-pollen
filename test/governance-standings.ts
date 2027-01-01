import { describe, it, expect, afterEach, vi } from "vitest";
import { Client } from "../src/index.js";

afterEach(() => vi.restoreAllMocks());

function mockNode(handler: (method: string, params: any) => unknown) {
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    const result = handler(method.split(".")[1], params);
    return Promise.resolve(new Response(JSON.stringify({ id, jsonrpc: "2.0", result })));
  });
}

const proposal = (id: number, daily: number, start = "2026-01-01T00:00:00") => ({
  id,
  daily_pay: `${daily}.000 HBD`,
  start_date: start,
});
const account = (name: string, own: number, proxied = 0, proxy = "") => ({
  name,
  vesting_shares: `${own}.000000 VESTS`,
  proxied_vsf_votes: [proxied * 1e6, 0, 0, 0],
  proxy,
});

describe("governance standings", () => {
  const client = new Client("https://api.hive.blog");

  it("pays from the top until the budget or the return proposal is reached", async () => {
    mockNode((method) => {
      if (method === "list_proposals") {
        return [
          proposal(5, 60),
          proposal(6, 10, "2027-06-01T00:00:00"),
          proposal(7, 60),
          proposal(8, 5),
          proposal(0, 1000000),
          proposal(9, 1),
        ];
      }
      if (method === "get_dynamic_global_properties") return { time: "2027-01-01T00:00:00" };
      return [{ hbd_balance: "10000.000 HBD" }];
    });

    const result = await client.governance.getProposalStandings();

    expect(result.estimatedDailyBudget).toBe(100);
    expect(result.returnProposalSeen).toBe(true);
    expect(
      result.standings.map((s) => [
        s.proposal.id,
        s.status,
        s.estimatedDailyPay,
        s.aboveReturnProposal,
      ]),
    ).toEqual([
      [5, "funded", 60, true],
      [6, "not-started", 0, true],
      [7, "partial", 40, true],
      [8, "unfunded", 0, true],
      [0, "return", 0, false],
      [9, "unfunded", 0, false],
    ]);
  });

  it("collects witness voters across pages, stops at the next witness and sorts by weight", async () => {
    const first = Array.from({ length: 1000 }, (_, i) => `a${String(i).padStart(4, "0")}`);
    const starts: string[] = [];
    mockNode((method, params) => {
      if (method === "get_witness_by_account") return { owner: "w", votes: "2220000000" };
      if (method === "list_witness_votes") {
        starts.push(params.start[1]);
        const page =
          params.start[1] === ""
            ? first.map((a) => ({ witness: "w", account: a }))
            : [
                { witness: "w", account: "a0999" },
                { witness: "w", account: "big" },
                { witness: "x", account: "other" },
              ];
        return { votes: page };
      }
      return (params[0] as string[]).map((name) =>
        name === "big"
          ? { ...account(name, 8, 100), delayed_votes: [{ val: "3000000" }] }
          : name === "a0000"
            ? account(name, 500, 0, "someone")
            : account(name, 1),
      );
    });

    const { voters, listedVests, chainTotalVests, coverage } =
      await client.governance.getWitnessVoters("w");

    expect(listedVests).toBe(1104);
    expect(chainTotalVests).toBe(2220);
    expect(coverage).toBeCloseTo(1104 / 2220);

    expect(starts).toEqual(["", "a0999"]);
    expect(voters).toHaveLength(1001);
    expect(voters[0]).toMatchObject({
      account: "big",
      ownVests: 5,
      proxiedVests: 100,
      weightVests: 105,
    });
    expect(voters.at(-1)).toMatchObject({ account: "a0000", weightVests: 0 });
    expect(voters.some((v) => v.account === "other")).toBe(false);
  });

  it("keeps paging after a short page, and reports no total for an unknown proposal", async () => {
    mockNode((method, params) => {
      if (method === "find_proposals") return [];
      if (method === "list_proposal_votes") {
        const from = params[0][1];
        const names = from === "" ? ["a", "b"] : from === "b" ? ["b", "c"] : ["c"];
        return names.map((voter) => ({ voter, proposal: { id: 4 } }));
      }
      return (params[0] as string[]).map((name) => account(name, 1));
    });

    const result = await client.governance.getProposalVoters(4);

    expect(result.voters.map((v) => v.account)).toEqual(["a", "b", "c"]);
    expect(result.listedVests).toBe(3);
    expect(result.chainTotalVests).toBeNull();
    expect(result.coverage).toBeNull();
  });
});
