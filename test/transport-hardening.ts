import { describe, it, expect, afterEach, vi } from "vitest";
import http from "node:http";
import { Client } from "../src/index.js";

const closers: Array<() => void> = [];

afterEach(() => {
  vi.restoreAllMocks();
  while (closers.length > 0) closers.pop()!();
});

function serve(handler: http.RequestListener): Promise<string> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      closers.push(() => {
        server.closeAllConnections();
        server.close();
      });
      resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
    });
  });
}

const reply = JSON.stringify({ id: 0, jsonrpc: "2.0", result: "x".repeat(2000) });
const call = (client: Client) => client.call("condenser_api", "get_config");
const options = { timeout: 2000, failoverThreshold: 1, backoff: () => 5 };

describe("transport hardening", () => {
  it("does not follow redirects", async () => {
    let followed = 0;
    const target = await serve((_req, res) => {
      followed++;
      res.end(reply);
    });
    const url = await serve((_req, res) => {
      res.writeHead(307, { location: target });
      res.end();
    });

    await expect(call(new Client(url, { ...options, timeout: 100 }))).rejects.toThrow();
    expect(followed).toBe(0);
  });

  it("rejects a response whose Content-Length is over the cap, without retrying", async () => {
    let requests = 0;
    const url = await serve((_req, res) => {
      requests++;
      res.end(reply);
    });

    await expect(call(new Client(url, { ...options, maxResponseBytes: 1000 }))).rejects.toThrow(
      "exceeds 1000 bytes",
    );
    expect(requests).toBe(1);
  });

  it("rejects a chunked response that grows past the cap", async () => {
    const url = await serve((_req, res) => {
      res.write(reply.slice(0, 600));
      res.end(reply.slice(600));
    });

    await expect(call(new Client(url, { ...options, maxResponseBytes: 1000 }))).rejects.toThrow(
      "exceeds 1000 bytes",
    );
  });

  it("accepts a response under the cap", async () => {
    const url = await serve((_req, res) => res.end(reply));
    await expect(call(new Client(url, options))).resolves.toHaveLength(2000);
  });

  it("with requireHttps, rejects remote http nodes and allows loopback", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await expect(
      call(new Client("http://example.com", { ...options, requireHttps: true })),
    ).rejects.toThrow("Forbidden insecure RPC node URL");
    expect(fetchSpy).not.toHaveBeenCalled();

    const url = await serve((_req, res) => res.end(reply));
    await expect(call(new Client(url, { ...options, requireHttps: true }))).resolves.toBeDefined();
  });
});
