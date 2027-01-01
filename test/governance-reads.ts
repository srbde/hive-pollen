import { describe, it, expect, afterEach, vi } from "vitest";
import { Client } from "../src/index.js";

afterEach(() => vi.restoreAllMocks());

function capture() {
  const calls: Array<{ method: string; params: unknown }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    calls.push({ method, params });
    return Promise.resolve(new Response(JSON.stringify({ id, jsonrpc: "2.0", result: [] })));
  });
  return calls;
}

describe("governance reads", () => {
  const client = new Client("https://api.hive.blog");

  it("calls the witness methods", async () => {
    const calls = capture();
    await client.database.getWitnessByAccount("alice");
    await client.database.getWitnessesByVote();
    await client.database.getWitnessSchedule();
    expect(calls).toEqual([
      { method: "condenser_api.get_witness_by_account", params: ["alice"] },
      { method: "condenser_api.get_witnesses_by_vote", params: ["", 100] },
      { method: "condenser_api.get_witness_schedule", params: [] },
    ]);
  });

  it("calls the proposal methods with positional params", async () => {
    const calls = capture();
    await client.database.listProposals();
    await client.database.findProposals([0]);
    await client.database.listProposalVotes({ start: ["gtg"], limit: 5 });
    expect(calls).toEqual([
      {
        method: "condenser_api.list_proposals",
        params: [[], 100, "by_total_votes", "descending", "votable"],
      },
      { method: "condenser_api.find_proposals", params: [[0]] },
      {
        method: "condenser_api.list_proposal_votes",
        params: [["gtg"], 5, "by_voter_proposal", "ascending", "all"],
      },
    ]);
  });
});

describe("witness vote reads", () => {
  it("asks database_api and unwraps the votes", async () => {
    let sent: any;
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      sent = JSON.parse(String(init?.body));
      const result = { votes: [{ id: 1, witness: "w", account: "a" }] };
      return Promise.resolve(new Response(JSON.stringify({ id: sent.id, jsonrpc: "2.0", result })));
    });

    const client = new Client("https://api.hive.blog");
    const votes = await client.database.listWitnessVotes({ start: ["w", ""] });

    expect(sent.method).toBe("database_api.list_witness_votes");
    expect(sent.params).toEqual({ start: ["w", ""], limit: 100, order: "by_witness_account" });
    expect(votes).toEqual([{ id: 1, witness: "w", account: "a" }]);
  });
});
