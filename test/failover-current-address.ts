import { describe, it, expect, afterEach, vi } from "vitest";
import { Client, NodeHealthTracker } from "../src/index.js";

const A = "https://a.example";
const B = "https://b.example";
const C = "https://c.example";

afterEach(() => vi.restoreAllMocks());

/** Every node answers except those in `down`. Returns the URLs tried, in order. */
function mockNodes(down: Set<string>): string[] {
  const tried: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
    tried.push(String(url));
    if (down.has(String(url))) {
      const cause = Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
      return Promise.reject(new TypeError("fetch failed", { cause }));
    }
    return Promise.resolve(new Response(JSON.stringify({ id: 0, jsonrpc: "2.0", result: {} })));
  });
  return tried;
}

const newClient = () => new Client([A, B, C], { backoff: () => 1 });
const call = (client: Client, api = "condenser_api") => client.call(api, "get_config");

describe("failover prefers the current node", () => {
  it("does not retry a dead primary on the next call", async () => {
    const tried = mockNodes(new Set([A]));
    const client = newClient();

    await call(client);
    tried.length = 0;
    await call(client);

    expect(tried).toEqual([B]);
  });

  it("stays on the current node after the primary recovers", async () => {
    const down = new Set([A]);
    const tried = mockNodes(down);
    const client = newClient();

    await call(client);
    down.clear();
    tried.length = 0;
    await call(client);

    expect(tried).toEqual([B]);
  });

  it("returns to list order when the current node fails", async () => {
    const down = new Set([A]);
    const tried = mockNodes(down);
    const client = newClient();

    await call(client);
    down.clear();
    down.add(B);
    tried.length = 0;
    await call(client);

    expect(tried).toEqual([B, A]);
    expect(client.currentAddress).toBe(A);
  });

  it("does not promote a current node that is cooling down or rate-limited", async () => {
    const tried = mockNodes(new Set());

    const cooling = newClient();
    cooling.currentAddress = B;
    cooling.healthTracker.recordApiFailure(B, "condenser_api");
    cooling.healthTracker.recordApiFailure(B, "condenser_api");
    await call(cooling);

    const limited = newClient();
    limited.currentAddress = B;
    limited.healthTracker.recordRateLimit(B, 60);
    await call(limited);

    expect(tried).toEqual([A, A]);
  });
});

describe("health snapshot", () => {
  it("marks which APIs are cooling down", () => {
    const tracker = new NodeHealthTracker();
    tracker.recordApiFailure(A, "rc_api");
    tracker.recordApiFailure(A, "rc_api");
    tracker.recordApiFailure(A, "bridge");

    const node = tracker.getHealthSnapshot().get(A)!;
    expect(node.healthy).toBe(true);
    expect(node.apiFailures).toEqual({
      rc_api: { count: 2, coolingDown: true },
      bridge: { count: 1, coolingDown: false },
    });
  });
});
