/**
 * @file Hive protocol serialization.
 * @author Johan Nordberg <code@johan-nordberg.com>
 * @license
 * Copyright (c) 2017 Johan Nordberg. All Rights Reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 *  1. Redistribution of source code must retain the above copyright notice, this
 *     list of conditions and the following disclaimer.
 *
 *  2. Redistribution in binary form must reproduce the above copyright notice,
 *     this list of conditions and the following disclaimer in the documentation
 *     and/or other materials provided with the distribution.
 *
 *  3. Neither the name of the copyright holder nor the names of its contributors
 *     may be used to endorse or promote products derived from this software without
 *     specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
 * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED.
 * IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT,
 * INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING,
 * BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 * LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE
 * OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED
 * OF THE POSSIBILITY OF SUCH DAMAGE.
 *
 * You acknowledge that this software is not designed, licensed or intended for use
 * in the design, construction, operation or maintenance of any military facility.
 */

import { BinaryWriter } from "../utils.js";
import { PublicKey } from "../crypto.js";
import { Asset } from "./asset.js";
import { HexBuffer } from "./misc.js";
import { Operation } from "./operation.js";

/**
 * Function signature for writing one Hive protocol value to Pollen's native
 * byte writer.
 *
 * @param buffer - Destination binary writer.
 * @param data - Value to serialize.
 *
 * @remarks
 * Serializers are intentionally composable. Complex operation serializers are
 * built by combining primitive serializers for numbers, native `bigint`-backed
 * 64-bit values, strings, assets, public keys, arrays, options, and objects.
 *
 * @example
 * ```ts
 * const writer = new BinaryWriter()
 * Types.String(writer, 'pollen')
 * ```
 */
export type Serializer = (buffer: BinaryWriter, data: any) => void;

const VoidSerializer = (_buffer: BinaryWriter) => {
  throw new Error("Void can not be serialized");
};

const StringSerializer = (buffer: BinaryWriter, data: string) => {
  buffer.writeString(data);
};

const Int8Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeInt8(data);
};

const Int16Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeInt16(data);
};

const Int32Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeInt32(data);
};

const Int64Serializer = (buffer: BinaryWriter, data: number | string | bigint) => {
  buffer.writeInt64(data);
};

const UInt8Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeUint8(data);
};

const UInt16Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeUint16(data);
};

const UInt32Serializer = (buffer: BinaryWriter, data: number) => {
  buffer.writeUint32(data);
};

const UInt64Serializer = (buffer: BinaryWriter, data: number | string | bigint) => {
  buffer.writeUint64(data);
};

const BooleanSerializer = (buffer: BinaryWriter, data: boolean) => {
  buffer.writeUint8(data ? 1 : 0);
};

const StaticVariantSerializer =
  (itemSerializers: Serializer[]) => (buffer: BinaryWriter, data: [number, unknown]) => {
    const [id, item] = data;
    buffer.writeVarint32(id);
    itemSerializers[id](buffer, item);
  };

/**
 * Serialize asset with exact 64-bit integer precision.
 */
const AssetSerializer = (buffer: BinaryWriter, data: Asset | string | number) => {
  const asset = Asset.from(data).steem_symbols();
  const precision = asset.getPrecision();
  buffer.writeInt64(asset.toSatoshis());
  buffer.writeUint8(precision);
  for (let i = 0; i < 7; i++) {
    buffer.writeUint8(asset.symbol.charCodeAt(i) || 0);
  }
};

const DateSerializer = (buffer: BinaryWriter, data: string) => {
  buffer.writeUint32(Math.floor(new Date(data + "Z").getTime() / 1000));
};

function publicKeyBytes(data: PublicKey | string | null): Uint8Array {
  if (
    data === null ||
    (typeof data === "string" && data.endsWith("1111111111111111111111111111111114T1Anm"))
  ) {
    return new Uint8Array(33);
  }
  return PublicKey.from(data).key;
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

const PublicKeySerializer = (buffer: BinaryWriter, data: PublicKey | string | null) => {
  buffer.writeBytes(publicKeyBytes(data));
};

const BinarySerializer =
  (size?: number) => (buffer: BinaryWriter, data: Uint8Array | HexBuffer) => {
    data = HexBuffer.from(data);
    const len = data.buffer.length;
    if (size) {
      if (len !== size) {
        throw new Error(`Unable to serialize binary. Expected ${size} bytes, got ${len}`);
      }
    } else {
      buffer.writeVarint32(len);
    }
    buffer.writeBytes(data.buffer);
  };

const VariableBinarySerializer = BinarySerializer();

const FlatMapSerializer =
  (
    keySerializer: Serializer,
    valueSerializer: Serializer,
    compareKeys?: (a: any, b: any) => number,
  ) =>
  (buffer: BinaryWriter, data: [unknown, unknown][]) => {
    const entries = compareKeys ? [...data].sort((a, b) => compareKeys(a[0], b[0])) : data;
    buffer.writeVarint32(entries.length);
    for (const [key, value] of entries) {
      keySerializer(buffer, key);
      valueSerializer(buffer, value);
    }
  };

const ArraySerializer = (itemSerializer: Serializer) => (buffer: BinaryWriter, data: unknown[]) => {
  buffer.writeVarint32(data.length);
  for (const item of data) {
    itemSerializer(buffer, item);
  }
};

const ObjectSerializer =
  (keySerializers: [string, Serializer][]) => (buffer: BinaryWriter, data: any) => {
    for (const [key, serializer] of keySerializers) {
      try {
        serializer(buffer, data[key]);
      } catch (error: unknown) {
        if (error instanceof Error) {
          error.message = `${key}: ${error.message}`;
          throw error;
        }
        throw new Error(`${key}: ${String(error)}`);
      }
    }
  };

const OptionalSerializer =
  (valueSerializer: Serializer) => (buffer: BinaryWriter, data: unknown) => {
    if (data) {
      buffer.writeUint8(1);
      valueSerializer(buffer, data);
    } else {
      buffer.writeUint8(0);
    }
  };

const AuthoritySerializer = ObjectSerializer([
  ["weight_threshold", UInt32Serializer],
  [
    "account_auths",
    FlatMapSerializer(StringSerializer, UInt16Serializer, (a: string, b: string) =>
      a < b ? -1 : a > b ? 1 : 0,
    ),
  ],
  [
    "key_auths",
    FlatMapSerializer(
      PublicKeySerializer,
      UInt16Serializer,
      (a: PublicKey | string | null, b: PublicKey | string | null) =>
        compareBytes(publicKeyBytes(a), publicKeyBytes(b)),
    ),
  ],
]);

const BeneficiarySerializer = ObjectSerializer([
  ["account", StringSerializer],
  ["weight", UInt16Serializer],
]);

const PriceSerializer = ObjectSerializer([
  ["base", AssetSerializer],
  ["quote", AssetSerializer],
]);

const ProposalUpdateSerializer = ObjectSerializer([["end_date", DateSerializer]]);

const SignedBlockHeaderSerializer = ObjectSerializer([
  ["previous", BinarySerializer(20)],
  ["timestamp", DateSerializer],
  ["witness", StringSerializer],
  ["transaction_merkle_root", BinarySerializer(20)],
  ["extensions", ArraySerializer(VoidSerializer)],
  ["witness_signature", BinarySerializer(65)],
]);

const ChainPropertiesSerializer = ObjectSerializer([
  ["account_creation_fee", AssetSerializer],
  ["maximum_block_size", UInt32Serializer],
  ["hbd_interest_rate", UInt16Serializer],
]);

const OperationDataSerializer = (operationId: number, definitions: [string, Serializer][]) => {
  const objectSerializer = ObjectSerializer(definitions);
  return (buffer: BinaryWriter, data: any) => {
    buffer.writeVarint32(operationId);
    objectSerializer(buffer, data);
  };
};

const OperationSerializers: { [name: string]: Serializer } = {};
OperationSerializers.account_create = OperationDataSerializer(9, [
  ["fee", AssetSerializer],
  ["creator", StringSerializer],
  ["new_account_name", StringSerializer],
  ["owner", AuthoritySerializer],
  ["active", AuthoritySerializer],
  ["posting", AuthoritySerializer],
  ["memo_key", PublicKeySerializer],
  ["json_metadata", StringSerializer],
]);

OperationSerializers.account_create_with_delegation = OperationDataSerializer(41, [
  ["fee", AssetSerializer],
  ["delegation", AssetSerializer],
  ["creator", StringSerializer],
  ["new_account_name", StringSerializer],
  ["owner", AuthoritySerializer],
  ["active", AuthoritySerializer],
  ["posting", AuthoritySerializer],
  ["memo_key", PublicKeySerializer],
  ["json_metadata", StringSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.account_update = OperationDataSerializer(10, [
  ["account", StringSerializer],
  ["owner", OptionalSerializer(AuthoritySerializer)],
  ["active", OptionalSerializer(AuthoritySerializer)],
  ["posting", OptionalSerializer(AuthoritySerializer)],
  ["memo_key", PublicKeySerializer],
  ["json_metadata", StringSerializer],
]);

OperationSerializers.account_witness_proxy = OperationDataSerializer(13, [
  ["account", StringSerializer],
  ["proxy", StringSerializer],
]);

OperationSerializers.account_witness_vote = OperationDataSerializer(12, [
  ["account", StringSerializer],
  ["witness", StringSerializer],
  ["approve", BooleanSerializer],
]);

OperationSerializers.cancel_transfer_from_savings = OperationDataSerializer(34, [
  ["from", StringSerializer],
  ["request_id", UInt32Serializer],
]);

OperationSerializers.change_recovery_account = OperationDataSerializer(26, [
  ["account_to_recover", StringSerializer],
  ["new_recovery_account", StringSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.claim_account = OperationDataSerializer(22, [
  ["creator", StringSerializer],
  ["fee", AssetSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.claim_reward_balance = OperationDataSerializer(39, [
  ["account", StringSerializer],
  ["reward_hive", AssetSerializer],
  ["reward_hbd", AssetSerializer],
  ["reward_vests", AssetSerializer],
]);

OperationSerializers.comment = OperationDataSerializer(1, [
  ["parent_author", StringSerializer],
  ["parent_permlink", StringSerializer],
  ["author", StringSerializer],
  ["permlink", StringSerializer],
  ["title", StringSerializer],
  ["body", StringSerializer],
  ["json_metadata", StringSerializer],
]);

OperationSerializers.comment_options = OperationDataSerializer(19, [
  ["author", StringSerializer],
  ["permlink", StringSerializer],
  ["max_accepted_payout", AssetSerializer],
  ["percent_hbd", UInt16Serializer],
  ["allow_votes", BooleanSerializer],
  ["allow_curation_rewards", BooleanSerializer],
  [
    "extensions",
    ArraySerializer(
      StaticVariantSerializer([
        ObjectSerializer([["beneficiaries", ArraySerializer(BeneficiarySerializer)]]),
      ]),
    ),
  ],
]);

OperationSerializers.convert = OperationDataSerializer(8, [
  ["owner", StringSerializer],
  ["requestid", UInt32Serializer],
  ["amount", AssetSerializer],
]);

OperationSerializers.create_claimed_account = OperationDataSerializer(23, [
  ["creator", StringSerializer],
  ["new_account_name", StringSerializer],
  ["owner", AuthoritySerializer],
  ["active", AuthoritySerializer],
  ["posting", AuthoritySerializer],
  ["memo_key", PublicKeySerializer],
  ["json_metadata", StringSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.custom = OperationDataSerializer(15, [
  ["required_auths", ArraySerializer(StringSerializer)],
  ["id", UInt16Serializer],
  ["data", VariableBinarySerializer],
]);

OperationSerializers.custom_binary = OperationDataSerializer(35, [
  ["required_owner_auths", ArraySerializer(StringSerializer)],
  ["required_active_auths", ArraySerializer(StringSerializer)],
  ["required_posting_auths", ArraySerializer(StringSerializer)],
  ["required_auths", ArraySerializer(AuthoritySerializer)],
  ["id", StringSerializer],
  ["data", VariableBinarySerializer],
]);

OperationSerializers.custom_json = OperationDataSerializer(18, [
  ["required_auths", ArraySerializer(StringSerializer)],
  ["required_posting_auths", ArraySerializer(StringSerializer)],
  ["id", StringSerializer],
  ["json", StringSerializer],
]);

OperationSerializers.decline_voting_rights = OperationDataSerializer(36, [
  ["account", StringSerializer],
  ["decline", BooleanSerializer],
]);

OperationSerializers.delegate_vesting_shares = OperationDataSerializer(40, [
  ["delegator", StringSerializer],
  ["delegatee", StringSerializer],
  ["vesting_shares", AssetSerializer],
]);

OperationSerializers.delete_comment = OperationDataSerializer(17, [
  ["author", StringSerializer],
  ["permlink", StringSerializer],
]);

OperationSerializers.escrow_approve = OperationDataSerializer(31, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["agent", StringSerializer],
  ["who", StringSerializer],
  ["escrow_id", UInt32Serializer],
  ["approve", BooleanSerializer],
]);

OperationSerializers.escrow_dispute = OperationDataSerializer(28, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["agent", StringSerializer],
  ["who", StringSerializer],
  ["escrow_id", UInt32Serializer],
]);

OperationSerializers.escrow_release = OperationDataSerializer(29, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["agent", StringSerializer],
  ["who", StringSerializer],
  ["receiver", StringSerializer],
  ["escrow_id", UInt32Serializer],
  ["hbd_amount", AssetSerializer],
  ["hive_amount", AssetSerializer],
]);

OperationSerializers.escrow_transfer = OperationDataSerializer(27, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["hbd_amount", AssetSerializer],
  ["hive_amount", AssetSerializer],
  ["escrow_id", UInt32Serializer],
  ["agent", StringSerializer],
  ["fee", AssetSerializer],
  ["json_meta", StringSerializer],
  ["ratification_deadline", DateSerializer],
  ["escrow_expiration", DateSerializer],
]);

OperationSerializers.feed_publish = OperationDataSerializer(7, [
  ["publisher", StringSerializer],
  ["exchange_rate", PriceSerializer],
]);

OperationSerializers.limit_order_cancel = OperationDataSerializer(6, [
  ["owner", StringSerializer],
  ["orderid", UInt32Serializer],
]);

OperationSerializers.limit_order_create = OperationDataSerializer(5, [
  ["owner", StringSerializer],
  ["orderid", UInt32Serializer],
  ["amount_to_sell", AssetSerializer],
  ["min_to_receive", AssetSerializer],
  ["fill_or_kill", BooleanSerializer],
  ["expiration", DateSerializer],
]);

OperationSerializers.limit_order_create2 = OperationDataSerializer(21, [
  ["owner", StringSerializer],
  ["orderid", UInt32Serializer],
  ["amount_to_sell", AssetSerializer],
  ["exchange_rate", PriceSerializer],
  ["fill_or_kill", BooleanSerializer],
  ["expiration", DateSerializer],
]);

OperationSerializers.recover_account = OperationDataSerializer(25, [
  ["account_to_recover", StringSerializer],
  ["new_owner_authority", AuthoritySerializer],
  ["recent_owner_authority", AuthoritySerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.report_over_production = OperationDataSerializer(16, [
  ["reporter", StringSerializer],
  ["first_block", SignedBlockHeaderSerializer],
  ["second_block", SignedBlockHeaderSerializer],
]);

OperationSerializers.request_account_recovery = OperationDataSerializer(24, [
  ["recovery_account", StringSerializer],
  ["account_to_recover", StringSerializer],
  ["new_owner_authority", AuthoritySerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.reset_account = OperationDataSerializer(37, [
  ["reset_account", StringSerializer],
  ["account_to_reset", StringSerializer],
  ["new_owner_authority", AuthoritySerializer],
]);

OperationSerializers.set_reset_account = OperationDataSerializer(38, [
  ["account", StringSerializer],
  ["current_reset_account", StringSerializer],
  ["reset_account", StringSerializer],
]);

OperationSerializers.set_withdraw_vesting_route = OperationDataSerializer(20, [
  ["from_account", StringSerializer],
  ["to_account", StringSerializer],
  ["percent", UInt16Serializer],
  ["auto_vest", BooleanSerializer],
]);

OperationSerializers.transfer = OperationDataSerializer(2, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["amount", AssetSerializer],
  ["memo", StringSerializer],
]);

OperationSerializers.transfer_from_savings = OperationDataSerializer(33, [
  ["from", StringSerializer],
  ["request_id", UInt32Serializer],
  ["to", StringSerializer],
  ["amount", AssetSerializer],
  ["memo", StringSerializer],
]);

OperationSerializers.transfer_to_savings = OperationDataSerializer(32, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["amount", AssetSerializer],
  ["memo", StringSerializer],
]);

OperationSerializers.transfer_to_vesting = OperationDataSerializer(3, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["amount", AssetSerializer],
]);

OperationSerializers.vote = OperationDataSerializer(0, [
  ["voter", StringSerializer],
  ["author", StringSerializer],
  ["permlink", StringSerializer],
  ["weight", Int16Serializer],
]);

OperationSerializers.withdraw_vesting = OperationDataSerializer(4, [
  ["account", StringSerializer],
  ["vesting_shares", AssetSerializer],
]);

OperationSerializers.witness_update = OperationDataSerializer(11, [
  ["owner", StringSerializer],
  ["url", StringSerializer],
  ["block_signing_key", PublicKeySerializer],
  ["props", ChainPropertiesSerializer],
  ["fee", AssetSerializer],
]);

OperationSerializers.witness_set_properties = OperationDataSerializer(42, [
  ["owner", StringSerializer],
  [
    "props",
    FlatMapSerializer(StringSerializer, VariableBinarySerializer, (a: string, b: string) =>
      a < b ? -1 : a > b ? 1 : 0,
    ),
  ],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.account_update2 = OperationDataSerializer(43, [
  ["account", StringSerializer],
  ["owner", OptionalSerializer(AuthoritySerializer)],
  ["active", OptionalSerializer(AuthoritySerializer)],
  ["posting", OptionalSerializer(AuthoritySerializer)],
  ["memo_key", OptionalSerializer(PublicKeySerializer)],
  ["json_metadata", StringSerializer],
  ["posting_json_metadata", StringSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.create_proposal = OperationDataSerializer(44, [
  ["creator", StringSerializer],
  ["receiver", StringSerializer],
  ["start_date", DateSerializer],
  ["end_date", DateSerializer],
  ["daily_pay", AssetSerializer],
  ["subject", StringSerializer],
  ["permlink", StringSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.update_proposal_votes = OperationDataSerializer(45, [
  ["voter", StringSerializer],
  ["proposal_ids", ArraySerializer(Int64Serializer)],
  ["approve", BooleanSerializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.remove_proposal = OperationDataSerializer(46, [
  ["proposal_owner", StringSerializer],
  ["proposal_ids", ArraySerializer(Int64Serializer)],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

OperationSerializers.update_proposal = OperationDataSerializer(47, [
  ["proposal_id", UInt64Serializer],
  ["creator", StringSerializer],
  ["daily_pay", AssetSerializer],
  ["subject", StringSerializer],
  ["permlink", StringSerializer],
  [
    "extensions",
    ArraySerializer(StaticVariantSerializer([VoidSerializer, ProposalUpdateSerializer])),
  ],
]);

OperationSerializers.collateralized_convert = OperationDataSerializer(48, [
  ["owner", StringSerializer],
  ["requestid", UInt32Serializer],
  ["amount", AssetSerializer],
]);

OperationSerializers.recurrent_transfer = OperationDataSerializer(49, [
  ["from", StringSerializer],
  ["to", StringSerializer],
  ["amount", AssetSerializer],
  ["memo", StringSerializer],
  ["recurrence", UInt16Serializer],
  ["executions", UInt16Serializer],
  ["extensions", ArraySerializer(VoidSerializer)],
]);

const OperationSerializer = (buffer: BinaryWriter, operation: Operation) => {
  const serializer = OperationSerializers[operation[0]];
  if (!serializer) {
    throw new Error(`No serializer for operation: ${operation[0]}`);
  }
  try {
    serializer(buffer, operation[1]);
  } catch (error: unknown) {
    if (error instanceof Error) {
      error.message = `${operation[0]}: ${error.message}`;
      throw error;
    }
    throw new Error(`${operation[0]}: ${String(error)}`);
  }
};

const TransactionSerializer = ObjectSerializer([
  ["ref_block_num", UInt16Serializer],
  ["ref_block_prefix", UInt32Serializer],
  ["expiration", DateSerializer],
  ["operations", ArraySerializer(OperationSerializer)],
  ["extensions", ArraySerializer(StringSerializer)],
]);

const EncryptedMemoSerializer = ObjectSerializer([
  ["from", PublicKeySerializer],
  ["to", PublicKeySerializer],
  ["nonce", UInt64Serializer],
  ["check", UInt32Serializer],
  ["encrypted", BinarySerializer()],
]);

/**
 * Hive protocol serializer registry.
 *
 * @remarks
 * `Types` is the internal engine behind transaction signing, transaction id
 * generation, memo envelopes, and witness property encoding. Each member writes
 * one Hive-compatible value into a {@link BinaryWriter}, which is backed by
 * `Uint8Array` and `DataView` rather than legacy byte-buffer dependencies. The
 * object is exported for advanced protocol tooling, but most applications
 * should use higher-level helpers such as `client.broadcast`.
 *
 * @example
 * ```ts
 * const writer = new BinaryWriter()
 * Types.Transaction(writer, transaction)
 *
 * const bytes = writer.getBuffer()
 * ```
 *
 * @throws Error
 * Individual serializers throw when a value cannot be represented in the
 * expected Hive wire format, such as a binary field with the wrong byte length
 * or an operation name with no registered serializer.
 */
export const Types = {
  Array: ArraySerializer,
  Asset: AssetSerializer,
  Authority: AuthoritySerializer,
  Binary: BinarySerializer,
  Boolean: BooleanSerializer,
  Date: DateSerializer,
  EncryptedMemo: EncryptedMemoSerializer,
  FlatMap: FlatMapSerializer,
  Int16: Int16Serializer,
  Int32: Int32Serializer,
  Int64: Int64Serializer,
  Int8: Int8Serializer,
  Object: ObjectSerializer,
  Operation: OperationSerializer,
  Optional: OptionalSerializer,
  Price: PriceSerializer,
  PublicKey: PublicKeySerializer,
  StaticVariant: StaticVariantSerializer,
  String: StringSerializer,
  Transaction: TransactionSerializer,
  UInt16: UInt16Serializer,
  UInt32: UInt32Serializer,
  UInt64: UInt64Serializer,
  UInt8: UInt8Serializer,
  Void: VoidSerializer,
};
