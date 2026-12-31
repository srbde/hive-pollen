import { describe, it, beforeAll, beforeEach, afterAll, afterEach, expect, vi } from "vitest";

import assert from "assert";
import { Types, Serializer, HexBuffer, OP, opFilter, utils } from "../src/index.js";
const { BinaryReader, BinaryWriter, makeBitMaskFilter, operationOrders } = utils;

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

  it("witness_set_properties sorts props in byte order", function () {
    // Byte order: "Z" (0x5a) < "_" (0x5f) < "a" (0x61), whereas localeCompare orders "_" < "a" < "Z"
    const sortedOp = [
      "witness_set_properties",
      {
        owner: "alice",
        props: [
          ["Z", "03"],
          ["_k", "02"],
          ["a", "01"],
        ],
        extensions: [],
      },
    ];
    const unsortedOp = [
      "witness_set_properties",
      {
        owner: "alice",
        props: [
          ["a", "01"],
          ["_k", "02"],
          ["Z", "03"],
        ],
        extensions: [],
      },
    ];

    assert.equal(serialize(Types.Operation, unsortedOp), serialize(Types.Operation, sortedOp));
  });

  it("Int64 and UInt64 serializers accept bigint, string, and number", function () {
    const intWriter = new BinaryWriter();
    Types.Int64(intWriter, -9007199254740993n);
    Types.Int64(intWriter, "-1");
    Types.Int64(intWriter, 42);
    assert.equal(
      Buffer.from(intWriter.getBuffer()).toString("hex"),
      "ffffffffffffdfff" + "ffffffffffffffff" + "2a00000000000000",
    );

    const uintWriter = new BinaryWriter();
    Types.UInt64(uintWriter, 9007199254740993n);
    Types.UInt64(uintWriter, "18446744073709551615");
    Types.UInt64(uintWriter, 42);
    assert.equal(
      Buffer.from(uintWriter.getBuffer()).toString("hex"),
      "0100000000002000" + "ffffffffffffffff" + "2a00000000000000",
    );
  });

  it("BinaryReader.readInt64 round-trips negative int64 while readUint64 remains unsigned", function () {
    const writer = new BinaryWriter();
    writer.writeInt64(-1n);
    writer.writeInt64(-9007199254740993n);
    writer.writeUint64(0xffffffffffffffffn);
    writer.writeUint64(9007199254740993n);

    const reader = new BinaryReader(writer.getBuffer());
    assert.equal(reader.readInt64(), -1n);
    assert.equal(reader.readInt64(), -9007199254740993n);
    assert.equal(reader.readUint64(), 0xffffffffffffffffn);
    assert.equal(reader.readUint64(), 9007199254740993n);
  });

  it("OP.escrow_approve and declined_voting_rights bitmask filters match protocol bit positions", function () {
    assert.equal(OP.escrow_approve, 1n << 31n);

    const mask = makeBitMaskFilter([operationOrders.declined_voting_rights]);
    assert.deepEqual(mask, [null, "268435456"]);

    const [low, high] = opFilter(OP.declined_voting_rights);
    assert.deepEqual([low, high], [0n, 268435456n]);
    assert.deepEqual([BigInt(mask[0] ?? 0), BigInt(mask[1] ?? 0)], [low, high]);
  });
});
