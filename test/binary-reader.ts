import { describe, it, expect } from "vitest";
import { BinaryReader, BinaryWriter } from "../src/utils.js";

const read = (bytes: number[]) => new BinaryReader(new Uint8Array(bytes)).readVarint32();

describe("BinaryReader guards", () => {
  it("round-trips varint32 values up to the 32-bit maximum", () => {
    for (const value of [0, 1, 127, 128, 16384, 0x7fffffff, 0x80000000, 0xffffffff]) {
      const writer = new BinaryWriter();
      writer.writeVarint32(value);
      expect(new BinaryReader(writer.getBuffer()).readVarint32()).toBe(value);
    }
  });

  it("rejects varints wider than 32 bits", () => {
    expect(() => read([0xff, 0xff, 0xff, 0xff, 0x10])).toThrow("exceeds 32 bits");
    expect(() => read([0x80, 0x80, 0x80, 0x80, 0x80, 0x01])).toThrow("exceeds 32 bits");
  });

  it("rejects non-minimal varints", () => {
    expect(() => read([0x80, 0x00])).toThrow("non-minimal");
    expect(() => read([0xff, 0x80, 0x00])).toThrow("non-minimal");
  });

  it("rejects truncated varints", () => {
    expect(() => read([])).toThrow();
    expect(() => read([0x80])).toThrow();
  });

  it("does not skip past the end or backwards", () => {
    const reader = new BinaryReader(new Uint8Array(4));
    reader.skip(4);
    expect(() => reader.skip(1)).toThrow("Out of bounds skip");
    expect(() => reader.skip(-1)).toThrow("Out of bounds skip");
  });
});
