import { describe, it, afterEach, vi } from "vitest";
import assert from "assert";
import http from "node:http";
import net from "node:net";
import { Client, VERSION, utils } from "../src/index.js";
import { TEST_NODE, agent } from "./_common.js";

function createLocalRpcServer(
  handler: (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<net.Socket>();
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => handler(req, body, res));
    });
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Unexpected server address"));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () =>
          new Promise<void>((resClose) => {
            for (const s of sockets) {
              s.destroy();
            }
            server.close(() => resClose());
          }),
      });
    });
  });
}

describe("client", function () {
  const client = new Client(TEST_NODE, { agent, timeout: 10000 });
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  // TODO: change api.hive.blog to testnet
  it("should handle failover", async () => {
    const bclient = new Client(["https://wrongapi.hive.blog", "https://api.hive.blog"], {
      timeout: 5000,
    });
    const result = await bclient.call<{ name: string }[]>("condenser_api", "get_accounts", [
      ["initminer"],
    ]);
    assert.equal(result.length, 1);
    assert.equal(result[0].name, "initminer");
  }, 30000);

  it("should make rpc call", async function () {
    const result = (await client.call("condenser_api", "get_accounts", [["initminer"]])) as any[];
    assert.equal(result.length, 1);
    assert.equal(result[0].name, "initminer");
  }, 30000);

  it("should handle rpc errors", async function () {
    try {
      await client.call("condenser_api", "i_like_turtles");
      assert(false, "should not be reached");
    } catch (error: any) {
      assert.equal(error.name, "RPCError");
      assert(
        error.message.includes(`no method with name 'i_like_turtles'`) || // pre-appbase
          error.message.includes(`Could not find method i_like_turtles`),
      ); // appbase

      const info = (error as any).info;
      assert(info.code === 10 || info.code === 4030100 || info.code === 4100100);
      assert(
        info.name === "assert_exception" ||
          info.name === "not_enough_rc_exception" ||
          info.name === "tx_missing_expiration" ||
          info.name === "transaction_expiration_exception",
      );
    }
  }, 30000);

  it("should format rpc errors", async function () {
    const tx = { operations: [["witness_update", {}]] };
    try {
      await client.call("condenser_api", "broadcast_transaction", [tx]);
      assert(false, "should not be reached");
    } catch (error: any) {
      // If the node is down, we might get a network/timeout error instead of RPCError
      if (
        error.name !== "RPCError" &&
        (error.name === "TypeError" || error.name === "FetchError" || utils.isTimeoutError(error))
      ) {
        console.warn("Skipping format rpc errors test due to node connectivity issues");
        return;
      }
      assert.equal(error.name, "RPCError");
      assert(
        error.message.includes("is_valid_account_name") ||
          error.message.includes("Account name") ||
          error.message.includes("expiration"),
      );
      const info = (error as any).info;
      assert(info.code === 10 || info.code === 4030100 || info.code === 4100100);
      assert(
        info.name === "assert_exception" ||
          info.name === "not_enough_rc_exception" ||
          info.name === "tx_missing_expiration" ||
          info.name === "transaction_expiration_exception",
      );
    }
  }, 30000);

  // bs, needs rework
  // it("should retry and timeout", async function() {
  //
  //   aclient.timeout = 1000;
  //   aclient.address = "https://jnordberg.github.io/pollen/FAIL";
  //   const backoff = aclient.backoff;
  //   let seenBackoff = false;
  //   aclient.backoff = tries => {
  //     seenBackoff = true;
  //     return backoff(tries);
  //   };
  //   const tx = { operations: [["witness_update", {}]] };
  //   try {
  //     await client.database.getChainProperties();
  //     assert(false, "should not be reached");
  //   } catch (error: any) {
  //     assert(seenBackoff, "should have seen backoff");
  //   }
  // });

  it("should fail validation with invalid node URL / protocols (SSRF check)", async () => {
    const invalidClient = new Client("ftp://wrong-protocol.hive.blog");
    try {
      await invalidClient.call("condenser_api", "get_accounts", [["initminer"]]);
      assert(false, "should have failed");
    } catch (error: any) {
      assert(
        error.message.includes("Invalid or insecure RPC node") ||
          error.message.includes("Forbidden"),
      );
    }

    const nonUrlClient = new Client("not-a-valid-url");
    try {
      await nonUrlClient.call("condenser_api", "get_accounts", [["initminer"]]);
      assert(false, "should have failed");
    } catch (error: any) {
      assert(error.message.includes("Invalid or insecure RPC node"));
    }
  });

  it("should safely format RPC errors with placeholder replacements without ReDoS", async () => {
    const mockResponse = {
      id: 0,
      jsonrpc: "2.0",
      error: {
        code: -32003,
        message: "Assertion failure",
        data: {
          stack: [
            {
              format:
                "Transaction failed: ${val_one} at block ${val_two} with code ${non_existent}",
              data: {
                val_one: "limit_exceeded",
                val_two: 123456,
              },
            },
          ],
        },
      },
    };

    const mockFetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementationOnce(() =>
        Promise.resolve(new Response(JSON.stringify(mockResponse), { status: 200 })),
      );

    try {
      const testClient = new Client("https://api.hive.blog");
      await testClient.call("condenser_api", "get_accounts", [["initminer"]]);
      assert(false, "should have failed");
    } catch (error: any) {
      assert.equal(error.name, "RPCError");
      assert.equal(
        error.message,
        "Transaction failed: limit_exceeded at block 123456 with code ${non_existent}",
      );
    }

    mockFetch.mockRestore();
  });

  it("should make rpc call against local http server", async () => {
    const server = await createLocalRpcServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      assert.equal(parsed.jsonrpc, "2.0");
      assert.equal(parsed.method, "condenser_api.get_accounts");
      assert.deepEqual(parsed.params, [["initminer"]]);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: parsed.id,
          jsonrpc: "2.0",
          result: [{ name: "initminer" }],
        }),
      );
    });
    closers.push(server.close);

    const localClient = new Client(server.url, { timeout: 5000 });
    const result = (await localClient.call("condenser_api", "get_accounts", [
      ["initminer"],
    ])) as any[];
    assert.equal(result.length, 1);
    assert.equal(result[0].name, "initminer");
  });

  it("should format stack-based RPCError against local http server", async () => {
    const server = await createLocalRpcServer((_req, body, res) => {
      const parsed = JSON.parse(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: parsed.id,
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Assert Exception: is_valid_account_name",
            data: {
              code: 10,
              name: "assert_exception",
              message: "Assert Exception",
              stack: [
                {
                  format: "is_valid_account_name(${name}): Account name is invalid (${reason})",
                  data: { name: "bad!", reason: "too short" },
                },
              ],
            },
          },
        }),
      );
    });
    closers.push(server.close);

    const localClient = new Client(server.url, { timeout: 5000 });
    try {
      await localClient.call("condenser_api", "broadcast_transaction", [
        { operations: [["witness_update", {}]] },
      ]);
      assert(false, "should not be reached");
    } catch (error: any) {
      assert.equal(error.name, "RPCError");
      assert(
        error.message.includes("is_valid_account_name(bad!): Account name is invalid (too short)"),
      );
      assert.equal(error.info.code, 10);
      assert.equal(error.info.name, "assert_exception");
    }
  });

  it("should send Content-Type, Accept, and User-Agent headers in Node requests", async () => {
    let capturedHeaders: http.IncomingHttpHeaders = {};
    const server = await createLocalRpcServer((req, body, res) => {
      capturedHeaders = req.headers;
      const parsed = JSON.parse(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          id: parsed.id,
          jsonrpc: "2.0",
          result: { ok: true },
        }),
      );
    });
    closers.push(server.close);

    const localClient = new Client(server.url, { timeout: 5000 });
    const result = await localClient.call<{ ok: boolean }>("condenser_api", "get_config");
    assert.deepEqual(result, { ok: true });
    assert.equal(capturedHeaders["content-type"], "application/json");
    assert(
      typeof capturedHeaders["accept"] === "string" &&
        capturedHeaders["accept"].includes("application/json"),
    );
    assert.equal(capturedHeaders["user-agent"], `pollen/${VERSION}`);
  });

  it("should handle partial stack entries in RPCError without throwing SyntaxError or TypeError", async () => {
    const cases: Array<{
      label: string;
      stackEntry: Record<string, unknown>;
      fallbackMessage: string;
      expectedMessage: string;
    }> = [
      {
        label: "missing data",
        stackEntry: { format: "oops" },
        fallbackMessage: "Fallback msg 1",
        expectedMessage: "oops",
      },
      {
        label: "missing format with null data",
        stackEntry: { data: null },
        fallbackMessage: "Fallback msg 2",
        expectedMessage: "Fallback msg 2",
      },
    ];

    for (const testCase of cases) {
      const server = await createLocalRpcServer((_req, body, res) => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            id: parsed.id,
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: testCase.fallbackMessage,
              data: {
                code: 10,
                name: "assert_exception",
                stack: [testCase.stackEntry],
              },
            },
          }),
        );
      });
      closers.push(server.close);

      const localClient = new Client(server.url, { timeout: 5000 });
      try {
        await localClient.call("condenser_api", "get_config");
        assert(false, `should have thrown RPCError for ${testCase.label}`);
      } catch (error: any) {
        assert.equal(error.name, "RPCError", `expected RPCError for ${testCase.label}`);
        assert.equal(error.message, testCase.expectedMessage);
      }
    }
  });
});
