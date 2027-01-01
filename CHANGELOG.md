# Changelog

Earlier versions are described in [GitHub Releases](https://github.com/srbde/hive-pollen/releases).

## 1.1.0 (unreleased)

### Before you upgrade
- **`send` returns only `{ id }`** (type `BroadcastResult`). It was typed as `TransactionConfirmation`, with `block_num` and `trx_num` that this call does not provide. TypeScript code reading those fields will no longer compile. Use `sendSynchronous` if you need them.
- **Redirects are refused.** A node URL that redirects now fails; point at the final URL.
- **Responses over 32 MiB fail.** Raise `maxResponseBytes` if you need more.
- **Block and operation streams handle missing blocks.** `getBlocks` no longer yields `null`. An unavailable block is retried (3 times, 1 s apart by default), reported through `onGap` (or a console warning), and skipped. Throw from `onGap` to stop the stream.
- **Stricter input checks.** WIF keys must decode to the right length, signing gives up after 256 attempts, and `BinaryReader` rejects oversized or non-minimal varints and out-of-bounds `skip`.
- **`bin` entry removed** from `package.json`. It pointed at a library module, not a command.

### Broadcasting
- `sendSynchronous` waits for block inclusion. Not every node serves it.
- `voteWitness`, `setWitnessProxy`, `voteProposals`, `createProposal`, `updateProposal`, `removeProposals`. All need the **active** key.

### Reads
- Witnesses: `getWitnessByAccount`, `getWitnessesByVote`, `getWitnessSchedule`, `listWitnessVotes`.
- Proposals: `listProposals`, `findProposals`, `listProposalVotes`.
- Custody: `getWithdrawRoutes`, `getSavingsWithdrawFrom`.
- `client.governance`: `getProposalStandings`, `getProposalVoters`, `getWitnessVoters`. Voter lists report their `coverage`.
- `pageHint`, `notReturned` and `historyHint` describe how much of a result you have.

### Resource Credits and mana
- `calculateRCMana` and `calculateVPMana` accept a target time.
- `calculateRCManaExact` and `calculateRCManaDelta` use `bigint` for exact values.

### Connections
- Calls start with the node that last answered, while it is healthy.
- The health snapshot shows which APIs are cooling down.
- New opt-in `requireHttps` option rejects plain `http:` URLs other than loopback.

### What we are working on next

Skyfall (Layer 2) support, as a separate `@srbde/pollen/l2` import. It is not part of this release.

- **Reading:** connect to L2 nodes, read blocks and transactions, and page through contract tables.
- **Sending:** pack and sign actions, then check whether they succeeded, failed or are still unknown.
- **Tokens and NFTs:** helpers to build common actions and read their results.
