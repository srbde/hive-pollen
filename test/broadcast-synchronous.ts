import { describe, it, expect, vi, afterEach } from "vitest";
import { Client, PrivateKey, cryptoUtils } from "../src/index.js";

const key = PrivateKey.fromSeed("sync-broadcast");
const client = () =>
  new Client(["https://one.example", "https://two.example"], {
    timeout: 100,
    backoff: () => 1,
  });
const signed = (c: Client) =>
  c.broadcast.sign(
    {
      ref_block_num: 1,
      ref_block_prefix: 2,
      expiration: "2030-01-01T00:00:00",
      operations: [],
      extensions: [],
    },
    key,
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe("broadcast.sendSynchronous", () => {
  it("returns the block position with the local transaction id", async () => {
    const methods: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      methods.push(JSON.parse(String(init?.body)).method);
      const result = { id: "from-node", block_num: 42, trx_num: 3, expired: false };
      return Promise.resolve(new Response(JSON.stringify({ id: 0, jsonrpc: "2.0", result })));
    });

    const c = client();
    const tx = signed(c);
    await expect(c.broadcast.sendSynchronous(tx)).resolves.toEqual({
      id: cryptoUtils.generateTrxId(tx),
      block_num: 42,
      trx_num: 3,
      expired: false,
    });
    expect(methods).toEqual(["condenser_api.broadcast_transaction_synchronous"]);
  });

  it("is not resent to another node after the request may have arrived", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      const cause = Object.assign(new Error("reset"), { code: "ECONNRESET" });
      return Promise.reject(new TypeError("fetch failed", { cause }));
    });

    const c = client();
    await expect(c.broadcast.sendSynchronous(signed(c))).rejects.toThrow();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
