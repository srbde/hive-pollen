import { describe, it, expect, vi } from "vitest";
import { base58 } from "@scure/base";
import { sha256 } from "@noble/hashes/sha2.js";

const signCalls = vi.hoisted(() => ({ count: 0 }));

// Every signature this mock returns is non-canonical.
vi.mock("@noble/curves/secp256k1.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("@noble/curves/secp256k1.js")>();
  return {
    ...real,
    secp256k1: {
      ...real.secp256k1,
      utils: real.secp256k1.utils,
      sign: () => {
        signCalls.count++;
        return new Uint8Array(65).fill(0xff);
      },
    },
  };
});

const { PrivateKey } = await import("../src/index.js");

function wif(payloadLength: number): string {
  const payload = new Uint8Array(payloadLength).fill(1);
  payload[0] = 0x80;
  const checksum = sha256(sha256(payload)).slice(0, 4);
  return base58.encode(new Uint8Array([...payload, ...checksum]));
}

describe("crypto guards", () => {
  it("rejects WIFs of the wrong length even with a valid checksum", () => {
    for (const length of [32, 34]) {
      expect(() => PrivateKey.fromString(wif(length))).toThrow("invalid length");
    }
    expect(() => PrivateKey.fromString(wif(33))).not.toThrow();
  });

  it("stops looking for a canonical signature after 256 attempts", () => {
    const key = PrivateKey.fromSeed("crypto-guards");
    expect(() => key.sign(new Uint8Array(32))).toThrow("canonical signature");
    expect(signCalls.count).toBe(256);
  });
});
