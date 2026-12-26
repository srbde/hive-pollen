import { describe, it, beforeAll, beforeEach, afterAll, afterEach, expect, vi } from "vitest";

import assert from "assert";
import { Types, Serializer, HexBuffer, utils } from "../src/index.js";
const { BinaryWriter } = utils;

/*
 Serializer tests in the format:
 [{"name": "Type[::Subtype]", "values": [["expected output as hex string", <value>]]}]
*/
import serializerTests from "./serializer-tests.json";

function serialize(serializer: Serializer, data: any) {
  const writer = new BinaryWriter();
  serializer(writer, data);
  return Buffer.from(writer.getBuffer()).toString("hex");
}

describe("serializers", function () {
  for (const test of serializerTests) {
    it(test.name, () => {
      let serializer: Serializer;
      if (test.name.indexOf("::") === -1) {
        serializer = (Types as any)[test.name];
      } else {
        const [base, ...sub] = test.name.split("::").map((t) => (Types as any)[t]);
        serializer = base(...sub);
      }
      for (const [expected, value] of test.values) {
        const actual = serialize(serializer, value);
        assert.equal(actual, expected);
      }
    });
  }

  it("Binary", function () {
    const data = HexBuffer.from("026400c800");
    const r1 = serialize(Types.Binary(), HexBuffer.from([0x80, 0x00, 0x80]));
    assert.equal(r1, "03800080");
    const r2 = serialize(Types.Binary(), HexBuffer.from(Buffer.from("026400c800", "hex")));
    assert.equal(r2, "05026400c800");
    const r3 = serialize(Types.Binary(5), HexBuffer.from(data));
    assert.equal(r3, "026400c800");
    assert.throws(() => {
      serialize(Types.Binary(10), data);
    });
  });

  it("Void", function () {
    assert.throws(() => {
      serialize(Types.Void, null);
    });
  });

  it("Invalid Operations", function () {
    assert.throws(() => {
      serialize(Types.Operation, ["transfer", {}]);
    });
    assert.throws(() => {
      serialize(Types.Operation, ["transfer", { from: 1 }]);
    });
    assert.throws(() => {
      serialize(Types.Operation, ["transfer", 10]);
    });
  });

  it("Asset preserves exact 64-bit precision above 2^53", function () {
    // 9007199254.740993 VESTS -> 9007199254740993 satoshis = 0x0020000000000001
    // Little-endian i64: 0100000000002000, precision 6 (06), "VESTS\0\0" (56455354530000)
    const hex = serialize(Types.Asset, "9007199254.740993 VESTS");
    assert.equal(hex, "01000000000020000656455354530000");

    const hex2 = serialize(Types.Asset, "9007199254.740999 VESTS");
    assert.equal(hex2, "07000000000020000656455354530000");
  });

  it("Authority sorts account_auths and key_auths in Hive wire order", function () {
    const keyA = "STM646QgiY7v8zFVBJAjrBzfnYeMVxwNvFFgKxNqHCH7UKT52zUNc"; // 0299810a...
    const keyB = "STM6iFC6UeanUXcwfVaWgvjg4cM1icsJ7F4cbyL4XhJvdLvwAnC1d"; // 02f021ae...

    const sortedAuth = {
      weight_threshold: 3,
      account_auths: [
        ["bob", 5],
        ["dave", 2],
      ],
      key_auths: [
        [keyA, 1],
        [keyB, 3],
      ],
    };
    const unsortedAuth = {
      weight_threshold: 3,
      account_auths: [
        ["dave", 2],
        ["bob", 5],
      ],
      key_auths: [
        [keyB, 3],
        [keyA, 1],
      ],
    };

    assert.equal(serialize(Types.Authority, unsortedAuth), serialize(Types.Authority, sortedAuth));
  });
});
