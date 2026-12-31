import { describe, it, beforeAll, beforeEach, afterAll, afterEach, expect, vi } from "vitest";
import assert from "assert";
import { inspect } from "util";
import { randomBytes, createHash } from "crypto";
import { base58 } from "@scure/base";

import {
  DEFAULT_ADDRESS_PREFIX,
  DEFAULT_CHAIN_ID,
  Operation,
  PrivateKey,
  PublicKey,
  Signature,
  cryptoUtils,
  Transaction,
  Types,
  utils,
} from "../src/index.js";

describe("crypto", function () {
  const testnetPrefix = "STX";
  const testnetPair = {
    private: "5JQy7moK9SvNNDxn8rKNfQYFME5VDYC2j9Mv2tb7uXV5jz3fQR8",
    public: "STX8FiV6v7yqYWTZz8WuFDckWr62L9X34hCy6koe8vd2cDJHimtgM",
  };
  const mainPair = {
    private: "5K2yDAd9KAZ3ZitBsAPyRka9PLFemUrbcL6UziZiPaw2c6jCeLH",
    public: "STM8QykigLRi9ZUcNy1iXGY3KjRuCiLM8Ga49LHti1F8hgawKFc3K",
  };
  const mainPairPub = Buffer.from(
    "03d0519ddad62bd2a833bee5dc04011c08f77f66338c38d99c685dee1f454cd1b8",
    "hex",
  );

  const testSig =
    "202c52188b0ecbc26c766fe6d3ec68dac58644f43f43fc7d97da122f76fa028f98691dd48b44394bdd8cecbbe66e94795dcf53291a1ef7c16b49658621273ea68e";
  const testKey = PrivateKey.from(randomBytes(32));

  it("should decode public keys", function () {
    const k1 = PublicKey.fromString(testnetPair.public);
    assert.equal(k1.prefix, testnetPrefix);
    assert(k1.toString(), testnetPair.public);
    const k2 = PublicKey.from(mainPair.public);
    assert(k2.toString(), mainPair.public);
    const k3 = new PublicKey(mainPairPub, "STM");
    assert(k2.toString(), k3.toString());
    const k4 = PublicKey.from(testnetPair.public);
    assert(k4.toString(), testnetPair.public);
  });

  it("should decode private keys", function () {
    const k1 = PrivateKey.fromString(testnetPair.private);
    assert(k1.toString(), testnetPair.private);
    const k2 = PrivateKey.from(mainPair.private);
    assert(k2.toString(), mainPair.private);
  });

  it("should create public from private", function () {
    const key = PrivateKey.fromString(testnetPair.private);
    assert(key.createPublic().toString(), testnetPair.public);
  });

  it("should handle prefixed keys", function () {
    const key = PublicKey.from(testnetPair.public);
    assert(key.toString(), testnetPair.public);
    assert(
      PrivateKey.fromString(testnetPair.private).createPublic(testnetPrefix).toString(),
      testnetPair.public,
    );
  });

  // it("should conceal private key when inspecting", function() {
  //   const key = PrivateKey.fromString(testnetPair.private);
  //   // assert.equal(inspect(key), "PrivateKey: 5JQy7m...z3fQR8");
  //   assert.equal(
  //     inspect(key.createPublic(testnetPrefix).toString()),
  //     "STX8FiV6v7yqYWTZz8WuFDckWr62L9X34hCy6koe8vd2cDJHimtgM"
  //   );
  // });

  it("should sign and verify", function () {
    const message = randomBytes(32);
    const signature = testKey.sign(message);
    assert(testKey.createPublic().verify(message, signature));
    signature.data[3] ^= 0xff;
    assert(!testKey.createPublic().verify(message, signature));
  });

  it("should de/encode signatures", function () {
    const signature = Signature.fromString(testSig);
    assert.equal(signature.toString(), testSig);
  });

  it("should recover pubkey from signatures", function () {
    const key = PrivateKey.fromString(testnetPair.private);
    const msg = randomBytes(32);
    const signature = key.sign(msg);
    assert.equal(signature.recover(msg).toString(), key.createPublic().toString());
  });

  it("should create key from login", function () {
    const key = PrivateKey.fromLogin("foo", "barman");
    assert.equal(
      key.createPublic().toString(),
      "STM87F7tN56tAUL2C6J9Gzi9HzgNpZdi6M2cLQo7TjDU5v178QsYA",
    );
  });

  it("should sign and verify transaction", async function () {
    const tx: Transaction = {
      ref_block_num: 1234,
      ref_block_prefix: 1122334455,
      expiration: "2017-07-15T16:51:19",
      extensions: ["long-pants"],
      operations: [["vote", { voter: "foo", author: "bar", permlink: "baz", weight: 10000 }]],
    };
    const key = PrivateKey.fromSeed("hello");
    const writer = new utils.BinaryWriter();
    Types.Transaction(writer, tx);
    const data = writer.getBuffer();
    const digest = createHash("sha256")
      .update(Buffer.concat([DEFAULT_CHAIN_ID, Buffer.from(data)]))
      .digest();
    const signed = cryptoUtils.signTransaction(tx, key);
    const pkey = key.createPublic();
    const sig = Signature.fromString(signed.signatures[0]);
    assert(pkey.verify(digest, sig));
    assert.equal(
      sig.recover(digest).toString(),
      "STM7s4VJuYFfHq8HCPpgC649Lu7CjA1V9oXgPfv8f3fszKMk3Kny9",
    );
  });

  it("should handle serialization errors", function () {
    const tx: any = {
      ref_block_num: 1234,
      ref_block_prefix: 1122334455,
      expiration: new Date().toISOString().slice(0, -5),
      extensions: [],
      operations: [["shutdown_network", {}]],
    };
    try {
      cryptoUtils.signTransaction(tx, testKey);
      assert(false, "should not be reached");
    } catch (error: any) {
      assert.equal(error.name, "SerializationError");
    }
  });

  it("should strictly validate hex strings in fromHex", function () {
    expect(Array.from(utils.fromHex(""))).toEqual([]);
    expect(Array.from(utils.fromHex("deadBEEF"))).toEqual([0xde, 0xad, 0xbe, 0xef]);

    const badHexInputs = [
      "abc", // odd length
      "zz", // non-hex pair
      "1g", // partial non-hex
      "0xdeadbeef", // 0x prefix
      " deadbeef", // leading whitespace
      "deadbeef ", // trailing whitespace
      "de ad", // internal whitespace
      "1f" + "zz".repeat(64), // malformed 130-char signature
    ];
    for (const bad of badHexInputs) {
      expect(() => utils.fromHex(bad)).toThrow(/Invalid hex string/);
    }
    expect(() => utils.fromHex(null as any)).toThrow(/Invalid hex string/);
    expect(() => utils.fromHex(123 as any)).toThrow(/Invalid hex string/);
  });

  it("should reject malformed signatures and out-of-range recovery bytes", function () {
    // Non-hex 130-char string
    expect(() => Signature.fromString("1f" + "zz".repeat(64))).toThrow(/Invalid hex string/);
    expect(() => Signature.fromString("1f" + "1g".repeat(64))).toThrow(/Invalid hex string/);
    // Empty, short, and long signatures
    expect(() => Signature.fromString("")).toThrow();
    expect(() => Signature.fromString("1f".repeat(64))).toThrow();
    expect(() => Signature.fromString("1f".repeat(66))).toThrow();
    // Trailing garbage after 130 valid hex chars
    expect(() => Signature.fromString(testSig + "zz")).toThrow(/Invalid hex string/);

    // Out-of-range recovery header bytes (valid Hive wire range is 27..34)
    for (const badHeader of [0, 1, 3, 26, 35, 0xff]) {
      const buf = new Uint8Array(65);
      buf[0] = badHeader;
      expect(() => Signature.fromBuffer(buf)).toThrow(/invalid signature recovery byte/);
    }

    // Out-of-range recovery id in Signature constructor (valid is 0..3)
    expect(() => new Signature(new Uint8Array(64), -1)).toThrow(/invalid signature recovery id/);
    expect(() => new Signature(new Uint8Array(64), 4)).toThrow(/invalid signature recovery id/);
    expect(() => new Signature(new Uint8Array(64), 1.5)).toThrow(/invalid signature recovery id/);
  });

  it("should return false in PublicKey.verify for non-32-byte digests without throwing", function () {
    const pub = testKey.createPublic();
    const validMsg = randomBytes(32);
    const sig = testKey.sign(validMsg);

    expect(pub.verify(validMsg, sig)).toBe(true);
    for (const len of [0, 1, 31, 33, 64]) {
      expect(pub.verify(new Uint8Array(len), sig)).toBe(false);
    }
    expect(pub.verify("not-a-uint8array" as any, sig)).toBe(false);
    expect(pub.verify(validMsg, null as any)).toBe(false);
  });

  it("should round-trip valid Hive signatures cleanly", function () {
    const key = PrivateKey.fromString(testnetPair.private);
    const pub = key.createPublic(testnetPrefix);
    const digest = randomBytes(32);
    const sig = key.sign(digest);
    const encoded = sig.toString();
    const decoded = Signature.fromString(encoded);

    expect(decoded.toString()).toBe(encoded);
    expect(pub.verify(digest, decoded)).toBe(true);
    expect(decoded.recover(digest, testnetPrefix).toString()).toBe(pub.toString());
  });

  it("cryptoUtils.isWif validates WIF payload length and 0x80 network prefix", function () {
    const encodeBase58Check = (payload: Uint8Array) => {
      const checksum = cryptoUtils.doubleSha256(payload).slice(0, 4);
      const full = new Uint8Array(payload.length + 4);
      full.set(payload, 0);
      full.set(checksum, payload.length);
      return base58.encode(full);
    };

    expect(cryptoUtils.isWif(mainPair.private)).toBe(true);
    expect(cryptoUtils.isWif(testnetPair.private)).toBe(true);

    // Valid base58check checksum, but wrong payload length (10 bytes instead of 33)
    const shortPayload = new Uint8Array(10);
    shortPayload[0] = 0x80;
    expect(cryptoUtils.isWif(encodeBase58Check(shortPayload))).toBe(false);

    // Valid base58check checksum and 33-byte length, but wrong network prefix (0x81 instead of 0x80)
    const wrongPrefixPayload = new Uint8Array(33);
    wrongPrefixPayload[0] = 0x81;
    expect(cryptoUtils.isWif(encodeBase58Check(wrongPrefixPayload))).toBe(false);

    // Valid 33-byte 0x80 payload with corrupted checksum
    const validPayload = new Uint8Array(33);
    validPayload[0] = 0x80;
    const validWif = encodeBase58Check(validPayload);
    expect(cryptoUtils.isWif(validWif)).toBe(true);
    expect(cryptoUtils.isWif("not-a-valid-wif")).toBe(false);
  });
});
