import { describe, it, expect, afterEach, vi } from "vitest";
import { Client, PrivateKey } from "../src/index.js";

afterEach(() => vi.restoreAllMocks());

/** Mocks the node and returns the operations of every broadcast transaction. */
function capture() {
  const sent: any[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    let result: unknown = {};
    if (method.endsWith("get_dynamic_global_properties")) {
      result = {
        head_block_number: 1000,
        head_block_id: "000003e8".padEnd(40, "a"),
        time: "2027-01-01T00:00:00",
      };
    } else {
      sent.push(...params[0].operations);
    }
    return Promise.resolve(new Response(JSON.stringify({ id, jsonrpc: "2.0", result })));
  });
  return sent;
}

describe("governance broadcasts", () => {
  const client = new Client("https://api.hive.blog");
  const key = PrivateKey.fromSeed("governance");

  it("votes for a witness and sets a proxy", async () => {
    const sent = capture();
    await client.broadcast.voteWitness({ account: "a", witness: "w", approve: true }, key);
    await client.broadcast.setWitnessProxy({ account: "a", proxy: "" }, key);
    expect(sent).toEqual([
      ["account_witness_vote", { account: "a", witness: "w", approve: true }],
      ["account_witness_proxy", { account: "a", proxy: "" }],
    ]);
  });

  it("sorts proposal ids, drops repeats and defaults extensions", async () => {
    const sent = capture();
    const ids = [12, 3, 12];
    await client.broadcast.voteProposals({ voter: "a", proposal_ids: ids, approve: true }, key);
    await client.broadcast.removeProposals({ proposal_owner: "a", proposal_ids: ids }, key);
    expect(sent.map(([name, data]) => [name, data.proposal_ids, data.extensions])).toEqual([
      ["update_proposal_votes", [3, 12], []],
      ["remove_proposal", [3, 12], []],
    ]);
    expect(ids).toEqual([12, 3, 12]);
  });

  it("serializes and signs proposal creation and update", async () => {
    const sent = capture();
    const common = { creator: "a", daily_pay: "1.000 HBD", subject: "s", permlink: "p" };
    await client.broadcast.createProposal(
      {
        ...common,
        receiver: "a",
        start_date: "2027-02-01T00:00:00",
        end_date: "2027-03-01T00:00:00",
      },
      key,
    );
    await client.broadcast.updateProposal({ ...common, proposal_id: 7 }, key);
    expect(sent.map(([name]) => name)).toEqual(["create_proposal", "update_proposal"]);
  });
});
