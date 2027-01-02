# Changelog

Earlier versions are described in [GitHub Releases](https://github.com/srbde/hive-pollen/releases).

## 1.1.1 (2027-01-02)

Maintenance and documentation release.

- **Dependencies:** updated `@noble/curves` (`2.5.2`), `@noble/hashes` (`2.5.1`), `core-js` (`3.52.0`), and dev/build tooling; resolved all transitive devDependency audit alerts.
- **Docs & CI:** published VitePress documentation to GitHub Pages (`https://srbde.github.io/hive-pollen/`) on release and upgraded GitHub Actions workflows to Node 24-native versions.

## 1.1.0 (2027-01-02)

This release adds governance tools, confirmed broadcasting and exact Resource Credit math, and makes node connections safer.

### Before you upgrade

- **`send` now returns only `{ id }`** (type `BroadcastResult`). The old type also listed fields such as `block_num` that this call never provided, so TypeScript code that reads them will no longer compile. Use `sendSynchronous` if you need them.
- **Redirects are refused.** If a node URL redirects, use the final URL instead.
- **Responses over 32 MiB are rejected.** Set the `maxResponseBytes` client option if you need more.
- **Streams no longer return empty blocks.** `getBlocks` used to yield `null` for a block the node did not have. Block and operation streams now retry it (3 times, 1 second apart by default), then skip it and tell you through `onGap`, or a console warning. To stop the stream instead, throw from `onGap`.
- **Invalid input is caught earlier.** Private keys of the wrong length and malformed binary data now raise errors.
- **The `pollen` command entry is gone.** It did not run a working command.

### Broadcasting

- `sendSynchronous` waits until your transaction is in a block. Not every node supports it.
- You can now vote for witnesses (`voteWitness`), set a proxy (`setWitnessProxy`), and vote on, create, update and remove proposals (`voteProposals`, `createProposal`, `updateProposal`, `removeProposals`). All of these need your **active** key.

### Reading data

- **Witnesses:** `getWitnessByAccount`, `getWitnessesByVote`, `getWitnessSchedule` and `listWitnessVotes`.
- **Proposals:** `listProposals`, `findProposals` and `listProposalVotes`.
- **Withdrawals:** `getWithdrawRoutes` and `getSavingsWithdrawFrom`.
- **Governance views:** `client.governance` shows proposal funding standings (`getProposalStandings`) and who voted for a proposal or witness, ranked by weight (`getProposalVoters`, `getWitnessVoters`). Voter lists include `coverage`, the share of the total vote weight they account for.
- **Partial results:** `pageHint`, `notReturned` and `historyHint` help you tell users when there may be more data than you are showing.

### Resource Credits and voting mana

- `calculateRCMana` and `calculateVPMana` can project mana to a time you choose.
- `calculateRCManaExact` and `calculateRCManaDelta` give exact `bigint` values, which matters for accounts with very large RC.

### Connections

- Requests go first to the node that last answered, as long as it is healthy.
- The health snapshot now shows which APIs on a node are temporarily being avoided.
- The new `requireHttps` client option rejects unencrypted `http:` node URLs, except on your own machine. It is off by default.

### What we are working on next

Support for Skyfall, a Layer 2 network on Hive, as a separate `@srbde/pollen/l2` import. It is not part of this release.

- **Reading:** connect to Layer 2 nodes, and read blocks, transactions and contract tables.
- **Sending:** sign and send actions, then check whether they succeeded, failed or are still unknown.
- **Tokens and NFTs:** helpers for common actions and their results.
