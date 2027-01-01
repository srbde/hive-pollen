import { describe, it, expect, afterEach, vi } from "vitest";
import { Client } from "../src/index.js";

afterEach(() => vi.restoreAllMocks());

/** Block 11 is never available; block 12 appears on the second request. */
function mockNode() {
  const asked: Record<number, number> = {};
  vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
    const { id, method, params } = JSON.parse(String(init?.body));
    let result: unknown = { head_block_number: 100, last_irreversible_block_num: 100 };
    if (!method.endsWith("get_dynamic_global_properties")) {
      const num = params[0];
      asked[num] = (asked[num] ?? 0) + 1;
      const missing = num === 11 || (num === 12 && asked[num] === 1);
      if (method.endsWith("get_ops_in_block")) {
        result = missing ? [] : [{ block: num }];
      } else {
        result = missing ? null : { num };
      }
    }
    return Promise.resolve(new Response(JSON.stringify({ id, jsonrpc: "2.0", result })));
  });
  return asked;
}

async function drain<T>(stream: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of stream) items.push(item);
  return items;
}

const range = { from: 10, to: 13, gapRetries: 2, gapRetryDelayMs: 1 };

describe("stream gaps", () => {
  const client = new Client("https://api.hive.blog");

  it("retries, reports the gap and carries on", async () => {
    const asked = mockNode();
    const gaps: number[] = [];
    const ops = await drain(
      client.blockchain.getOperations({ ...range, onGap: (n) => void gaps.push(n) }),
    );
    expect(ops).toEqual([{ block: 10 }, { block: 12 }, { block: 13 }]);
    expect(gaps).toEqual([11]);
    expect([asked[11], asked[12]]).toEqual([3, 2]);
  });

  it("never yields a null block, and warns when nothing handles the gap", async () => {
    mockNode();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const blocks = await drain(client.blockchain.getBlocks(range));
    expect(blocks).toEqual([{ num: 10 }, { num: 12 }, { num: 13 }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("11"));
  });

  it("stops if the gap handler throws", async () => {
    mockNode();
    const stream = client.blockchain.getOperations({
      ...range,
      onGap: (n) => {
        throw new Error(`gap at ${n}`);
      },
    });
    await expect(drain(stream)).rejects.toThrow("gap at 11");
  });
});
