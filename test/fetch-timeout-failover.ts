import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import net from "node:net";
import { Client, utils } from "../src/index.js";

function createTrackedServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ url: string; close: () => Promise<void>; requestCount: () => number }> {
  return new Promise((resolve, reject) => {
    const sockets = new Set<net.Socket>();
    let count = 0;
    const server = http.createServer((req, res) => {
      count++;
      handler(req, res);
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
        requestCount: () => count,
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

function getUnusedPortUrl(): Promise<string> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Unexpected address")));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(`http://127.0.0.1:${port}`));
    });
  });
}

describe("fetch timeout and failover", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) await close();
    }
  });

  describe("error classification helpers", () => {
    const preConnCodes = ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "EAI_AGAIN"];
    const readFailoverCodes = [
      ...preConnCodes,
      "ECONNRESET",
      "ETIMEDOUT",
      "EPIPE",
      "EPROTO",
      "UND_ERR_SOCKET",
    ];

    it("extracts error codes from error.code, error.cause.code, and error.cause.cause.code", () => {
      for (const code of readFailoverCodes) {
        const direct = Object.assign(new Error("boom"), { code });
        const nested = new TypeError("fetch failed", {
          cause: Object.assign(new Error("socket error"), { code }),
        });
        const deepNested = new TypeError("fetch failed", {
          cause: new Error("wrapper", {
            cause: Object.assign(new Error("deep"), { code }),
          }),
        });

        expect(utils.extractErrorCode(direct)).toBe(code);
        expect(utils.extractErrorCode(nested)).toBe(code);
        expect(utils.extractErrorCode(deepNested)).toBe(code);
      }
    });

    it("ignores numeric DOMException codes and handles TimeoutError / AbortError cleanly", () => {
      const timeoutDomErr = new DOMException(
        "The operation was aborted due to timeout",
        "TimeoutError",
      );
      const abortDomErr = new DOMException("This operation was aborted", "AbortError");

      expect(typeof timeoutDomErr.code).toBe("number");
      expect(utils.extractErrorCode(timeoutDomErr)).toBeUndefined();
      expect(utils.extractErrorCode(abortDomErr)).toBeUndefined();

      expect(utils.isTimeoutError(timeoutDomErr)).toBe(true);
      expect(utils.isTimeoutError(abortDomErr)).toBe(true);

      expect(utils.isPreConnectionError(timeoutDomErr)).toBe(false);
      expect(utils.isPreConnectionError(abortDomErr)).toBe(false);

      expect(utils.shouldFailover(timeoutDomErr)).toBe(true);
      expect(utils.shouldFailover(abortDomErr)).toBe(true);
    });

    it("recognizes pre-connection errors on both error.code and error.cause.code, never on timeouts", () => {
      for (const code of preConnCodes) {
        const direct = Object.assign(new Error("net err"), { code });
        const nested = new TypeError("fetch failed", {
          cause: Object.assign(new Error("net err"), { code }),
        });
        expect(utils.isPreConnectionError(direct)).toBe(true);
        expect(utils.isPreConnectionError(nested)).toBe(true);
        expect(utils.shouldFailover(direct)).toBe(true);
        expect(utils.shouldFailover(nested)).toBe(true);
      }

      const etimedoutDirect = Object.assign(new Error("timed out"), { code: "ETIMEDOUT" });
      const etimedoutNested = new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" }),
      });
      const econnresetNested = new TypeError("fetch failed", {
        cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
      });

      expect(utils.isPreConnectionError(etimedoutDirect)).toBe(false);
      expect(utils.isPreConnectionError(etimedoutNested)).toBe(false);
      expect(utils.isPreConnectionError(econnresetNested)).toBe(false);

      expect(utils.shouldFailover(etimedoutDirect)).toBe(true);
      expect(utils.shouldFailover(etimedoutNested)).toBe(true);
      expect(utils.shouldFailover(econnresetNested)).toBe(true);
    });

    it("does not fail over on EINVALURL", () => {
      const err = Object.assign(new Error("Invalid URL"), { code: "EINVALURL" });
      expect(utils.shouldFailover(err)).toBe(false);
      expect(utils.isPreConnectionError(err)).toBe(false);
    });
  });

  it("fails over promptly from a blackholed server (headers never sent) to a healthy server", async () => {
    const blackhole = await createTrackedServer((_req, _res) => {
      // Intentionally hang forever without writing headers
    });
    closers.push(blackhole.close);

    const healthy = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { ok: true } }));
      });
    });
    closers.push(healthy.close);

    const client = new Client([blackhole.url, healthy.url], { timeout: 500 });
    const start = Date.now();
    const result = await client.call<{ ok: boolean }>("condenser_api", "get_config");
    const elapsed = Date.now() - start;

    expect(result).toEqual({ ok: true });
    expect(elapsed).toBeLessThan(2500);
    expect(blackhole.requestCount()).toBe(1);
    expect(healthy.requestCount()).toBe(1);
  });

  it("rejects single-node read call within timeout on blackholed server", async () => {
    const blackhole = await createTrackedServer((_req, _res) => {
      // Intentionally hang forever
    });
    closers.push(blackhole.close);

    const client = new Client(blackhole.url, { timeout: 500 });
    const start = Date.now();
    await expect(client.call("condenser_api", "get_config")).rejects.toThrow(/timed out/i);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(2000);
  });

  it("aborts a stalled response body and fails over to healthy server", async () => {
    const stalledBody = await createTrackedServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"id":0,"jsonrpc":"2.0","result":');
      // Never call res.end()
    });
    closers.push(stalledBody.close);

    const healthy = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { recovered: true } }));
      });
    });
    closers.push(healthy.close);

    const client = new Client([stalledBody.url, healthy.url], { timeout: 500 });
    const start = Date.now();
    const result = await client.call<{ recovered: boolean }>("condenser_api", "get_config");
    const elapsed = Date.now() - start;

    expect(result).toEqual({ recovered: true });
    expect(elapsed).toBeLessThan(2500);
    expect(stalledBody.requestCount()).toBe(1);
    expect(healthy.requestCount()).toBe(1);
  });

  it("fails over broadcast on pre-connection ECONNREFUSED (nested in error.cause.code)", async () => {
    const refusedUrl = await getUnusedPortUrl();

    const healthy = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { id: "tx123" } }));
      });
    });
    closers.push(healthy.close);

    const client = new Client([refusedUrl, healthy.url], { timeout: 1000 });
    const result = await client.call<{ id: string }>("condenser_api", "broadcast_transaction", [
      {},
    ]);

    expect(result).toEqual({ id: "tx123" });
    expect(healthy.requestCount()).toBe(1);
  });

  it("times out broadcast on blackholed node and MUST NOT fail over to second node", async () => {
    const blackhole = await createTrackedServer((_req, _res) => {
      // Intentionally hang forever
    });
    closers.push(blackhole.close);

    const secondNode = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { id: "duplicate" } }));
      });
    });
    closers.push(secondNode.close);

    const client = new Client([blackhole.url, secondNode.url], { timeout: 500 });
    const start = Date.now();
    await expect(client.call("condenser_api", "broadcast_transaction", [{}])).rejects.toThrow(
      /timed out/i,
    );
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(2000);
    expect(blackhole.requestCount()).toBe(1);
    expect(secondNode.requestCount()).toBe(0);
  });

  it("respects ClientOptions.timeout on slow-but-healthy reads instead of aborting at 500ms (issue #9)", async () => {
    const slowHealthy = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        setTimeout(() => {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { head_block_number: 123 } }),
          );
        }, 900);
      });
    });
    closers.push(slowHealthy.close);

    const client = new Client(slowHealthy.url, { timeout: 5000 });
    const result = await client.call<{ head_block_number: number }>(
      "condenser_api",
      "get_dynamic_global_properties",
    );

    expect(result).toEqual({ head_block_number: 123 });
    expect(slowHealthy.requestCount()).toBe(1);
  });

  it("supports custom ClientOptions.fetchTimeout for progressive per-attempt read timeouts", async () => {
    const blackhole = await createTrackedServer((_req, _res) => {
      // Intentionally hang forever
    });
    closers.push(blackhole.close);

    const healthy = await createTrackedServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: parsed.id, jsonrpc: "2.0", result: { ok: true } }));
      });
    });
    closers.push(healthy.close);

    const seenTries: number[] = [];
    const client = new Client([blackhole.url, healthy.url], {
      timeout: 5000,
      fetchTimeout: (tries) => {
        seenTries.push(tries);
        return (tries + 1) * 200;
      },
    });
    const start = Date.now();
    const result = await client.call<{ ok: boolean }>("condenser_api", "get_config");
    const elapsed = Date.now() - start;

    expect(result).toEqual({ ok: true });
    expect(seenTries).toEqual([0, 1]);
    expect(elapsed).toBeLessThan(1500);
    expect(blackhole.requestCount()).toBe(1);
    expect(healthy.requestCount()).toBe(1);
  });

  it("caps single-node retry attempt timeout to remaining overall timeout budget", async () => {
    let calls = 0;
    const slowFailThenHang = await createTrackedServer((_req, res) => {
      calls++;
      if (calls === 1) {
        setTimeout(() => {
          res.writeHead(503, { "Content-Type": "text/plain" });
          res.end("Service Unavailable");
        }, 250);
      }
      // Subsequent attempts hang forever
    });
    closers.push(slowFailThenHang.close);

    const client = new Client(slowFailThenHang.url, {
      timeout: 500,
      backoff: () => 25,
    });
    const start = Date.now();
    await expect(client.call("condenser_api", "get_config")).rejects.toThrow(/timed out/i);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(700);
    expect(slowFailThenHang.requestCount()).toBe(2);
  });

  it("does not sleep past overall timeout on single-node retry when backoff exceeds remaining budget", async () => {
    const slowFailThenHang = await createTrackedServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("Service Unavailable");
      }, 250);
    });
    closers.push(slowFailThenHang.close);

    // Default backoff (>= 500ms) exceeds the ~250ms remaining budget after the first failure
    const client = new Client(slowFailThenHang.url, { timeout: 500 });
    const start = Date.now();
    await expect(client.call("condenser_api", "get_config")).rejects.toThrow(/HTTP 503/);
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(450);
    expect(slowFailThenHang.requestCount()).toBe(1);
  });
});
