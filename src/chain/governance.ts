/**
 * @file Hive L1 governance read types: witnesses and DHF proposals.
 * Shapes follow `condenser_api` responses.
 */

/**
 * A witness record. Only commonly used fields are typed.
 */
export interface Witness {
  id: number;
  owner: string;
  created: string;
  url: string;
  /** Total vote weight, in millionths of VESTS. */
  votes: number | string;
  total_missed: number;
  last_confirmed_block_num: number;
  /** A disabled witness has a null key ending in `11111111111111111111`. */
  signing_key: string;
  running_version: string;
  props: Record<string, unknown>;
  hbd_exchange_rate: { base: string; quote: string };
  last_hbd_exchange_update: string;
  [key: string]: unknown;
}

/**
 * The current witness schedule. Only commonly used fields are typed.
 */
export interface WitnessSchedule {
  current_shuffled_witnesses: string[];
  num_scheduled_witnesses: number;
  next_shuffle_block_num: number;
  median_props: Record<string, unknown>;
  majority_version: string;
  [key: string]: unknown;
}

/**
 * A Decentralized Hive Fund proposal.
 */
export interface Proposal {
  id: number;
  proposal_id: number;
  creator: string;
  receiver: string;
  start_date: string;
  end_date: string;
  /** HBD amount string, such as `540.000 HBD`. */
  daily_pay: string;
  subject: string;
  permlink: string;
  /** Total vote weight, in millionths of VESTS. */
  total_votes: number | string;
  /** Not included by every method. */
  status?: string;
}

/** One account's vote for one proposal. */
export interface ProposalVote {
  id: number;
  voter: string;
  proposal: Proposal;
}

export type ProposalStatus = "all" | "inactive" | "active" | "expired" | "votable";

export type OrderDirection = "ascending" | "descending";

export interface ListProposalsQuery {
  /** Value to start at, matching `order`; for example `["alice"]` for `by_creator`. */
  start?: unknown[];
  limit?: number;
  order?: "by_creator" | "by_start_date" | "by_end_date" | "by_total_votes";
  direction?: OrderDirection;
  status?: ProposalStatus;
}

export interface ListProposalVotesQuery {
  /**
   * `[voter]` for `by_voter_proposal`, or `[proposalId]` for `by_proposal_voter`.
   * Results run on past the requested voter or proposal, so filter them.
   */
  start: unknown[];
  limit?: number;
  order?: "by_voter_proposal" | "by_proposal_voter";
  direction?: OrderDirection;
  status?: ProposalStatus;
}

/** One account's vote for one witness. */
export interface WitnessVote {
  id: number;
  witness: string;
  account: string;
}

export interface ListWitnessVotesQuery {
  /**
   * `[witness, account]` for `by_witness_account`, or `[account, witness]` for
   * `by_account_witness`. Results run on past the requested name, so filter them.
   */
  start: [string, string];
  limit?: number;
  order?: "by_witness_account" | "by_account_witness";
}
