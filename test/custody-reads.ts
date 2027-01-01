import { describe, it, expect, vi, afterEach } from "vitest";
import { Client } from "../src/index.js";

afterEach(() => {
  vi.restoreAllMocks();
});

function mockResult(result: unknown) {
  const requests: Array<{ method: string; params: unknown }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    const { method, params } = JSON.parse(String(init?.body));
    requests.push({ method, params });
    return Promise.resolve(new Response(JSON.stringify({ id: 0, jsonrpc: "2.0", result })));
  });
  return requests;
}

const client = new Client("https://one.example");

describe("custody reads", () => {
  it("getWithdrawRoutes defaults to outgoing and passes the route type", async () => {
    const route = { id: 1, from_account: "a", to_account: "b", percent: 2500, auto_vest: false };
    const requests = mockResult([route]);

    await expect(client.database.getWithdrawRoutes("a")).resolves.toEqual([route]);
    await client.database.getWithdrawRoutes("a", "all");
    expect(requests).toEqual([
      { method: "condenser_api.get_withdraw_routes", params: ["a", "outgoing"] },
      { method: "condenser_api.get_withdraw_routes", params: ["a", "all"] },
    ]);
  });

  it("getSavingsWithdrawFrom queries by sender", async () => {
    const requests = mockResult([]);

    await expect(client.database.getSavingsWithdrawFrom("a")).resolves.toEqual([]);
    expect(requests).toEqual([
      { method: "condenser_api.get_savings_withdraw_from", params: ["a"] },
    ]);
  });
});
