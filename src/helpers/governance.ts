/**
 * @file Hive L1 governance views: proposal standings and who voted.
 * Reads only, so no keys are needed.
 */

import { Proposal } from "../chain/governance.js";
import { Client } from "./../client.js";

/** The proposal that marks the funding line: its payments return to the fund. */
const RETURN_PROPOSAL_ID = 0;
const PAGE = 1000;

export type FundingStatus = "funded" | "partial" | "unfunded" | "not-started" | "return";

export interface ProposalStanding {
  /** Position by votes, starting at 1. */
  rank: number;
  status: FundingStatus;
  aboveReturnProposal: boolean;
  /** HBD the proposal would be paid per day as things stand. */
  estimatedDailyPay: number;
  proposal: Proposal;
}

export interface ProposalStandings {
  /** Estimated HBD available per day: 1/100 of the fund's balance. */
  estimatedDailyBudget: number;
  /**
   * Whether the list reached the Return Proposal. If not, the entries shown are
   * still the top ones, but there may be more that are not listed.
   */
  returnProposalSeen: boolean;
  /** Chain time the standings were computed for. */
  time: string;
  standings: ProposalStanding[];
}

export interface Voter {
  account: string;
  /** The account's own VESTS that count for voting, without recent power ups. */
  ownVests: number;
  /** VESTS proxied to the account by others. */
  proxiedVests: number;
  /** What the vote counts for; zero if the account has set a proxy. */
  weightVests: number;
  proxy: string;
}

export interface VoterList {
  /** Voters the node listed, heaviest first. */
  voters: Voter[];
  /** Sum of the listed voters' `weightVests`. */
  listedVests: number;
  /**
   * The chain's own total, which is what ranking uses. `null` if the witness or
   * proposal was not found.
   */
  chainTotalVests: number | null;
  /**
   * `listedVests / chainTotalVests`. A node gives no sign that a list is
   * complete, so this is the available check: below 1, voters may be missing.
   * It can differ either way because stake and totals move at different times,
   * so treat it as information, not an error.
   */
  coverage: number | null;
}

/** Voting weight views for witnesses and DHF proposals. */
export class GovernanceAPI {
  constructor(private readonly client: Client) {}

  /**
   * Ranks votable proposals by votes and marks which ones the budget reaches.
   *
   * @remarks
   * The chain pays from the most voted proposal down until the daily budget runs
   * out. The Return Proposal takes whatever is left when it is reached, so
   * nothing below it is paid. The budget is an estimate.
   */
  public async getProposalStandings(): Promise<ProposalStandings> {
    const [proposals, props, [fund]] = await Promise.all([
      this.client.database.listProposals({ limit: PAGE }),
      this.client.database.getDynamicGlobalProperties(),
      this.client.database.getAccounts(["hive.fund"]),
    ]);
    const estimatedDailyBudget = parseFloat(String(fund.hbd_balance)) / 100;
    const time = props.time;

    let left = estimatedDailyBudget;
    let aboveLine = true;
    const standings = proposals.map((proposal, index): ProposalStanding => {
      const base = { rank: index + 1, proposal, aboveReturnProposal: aboveLine };
      if (proposal.id === RETURN_PROPOSAL_ID) {
        const rest = aboveLine ? left : 0;
        aboveLine = false;
        left = 0;
        return { ...base, aboveReturnProposal: false, status: "return", estimatedDailyPay: rest };
      }
      if (proposal.start_date > time) {
        return { ...base, status: "not-started", estimatedDailyPay: 0 };
      }
      const asked = parseFloat(proposal.daily_pay);
      const paid = Math.min(asked, left);
      left -= paid;
      const status = paid >= asked ? "funded" : paid > 0 ? "partial" : "unfunded";
      return { ...base, status, estimatedDailyPay: paid };
    });

    return { estimatedDailyBudget, returnProposalSeen: !aboveLine, time, standings };
  }

  /**
   * Lists the accounts voting directly for a proposal, heaviest first.
   *
   * @remarks
   * Accounts proxying to a voter are counted in that voter's `proxiedVests`.
   * The sum may differ slightly from the proposal's `total_votes`, which the
   * chain recalculates periodically.
   */
  public async getProposalVoters(proposalId: number): Promise<VoterList> {
    const [proposal] = await this.client.database.findProposals([proposalId]);
    const names = await this.collect(async (from) => {
      const votes = await this.client.database.listProposalVotes({
        start: [proposalId, from],
        order: "by_proposal_voter",
        limit: PAGE,
      });
      return votes.map((v) => ({ name: v.voter, matches: v.proposal.id === proposalId }));
    });
    return this.summarize(await this.weigh(names), proposal?.total_votes);
  }

  /**
   * Lists the accounts voting directly for a witness, heaviest first.
   */
  public async getWitnessVoters(witness: string): Promise<VoterList> {
    const record = await this.client.database.getWitnessByAccount(witness);
    const names = await this.collect(async (from) => {
      const votes = await this.client.database.listWitnessVotes({
        start: [witness, from],
        limit: PAGE,
      });
      return votes.map((v) => ({ name: v.account, matches: v.witness === witness }));
    });
    return this.summarize(await this.weigh(names), record?.votes);
  }

  /** `total` is the chain's figure, in millionths of VESTS. */
  private summarize(voters: Voter[], total?: number | string): VoterList {
    const listedVests = voters.reduce((sum, v) => sum + v.weightVests, 0);
    const chainTotalVests = total === undefined ? null : Number(total) / 1e6;
    const coverage = chainTotalVests ? listedVests / chainTotalVests : null;
    return { voters, listedVests, chainTotalVests, coverage };
  }

  /**
   * Pages through an ordered vote list until it moves past the target or stops
   * adding names. A short page is not taken as the end, since a node may return
   * fewer rows than asked.
   */
  private async collect(
    page: (from: string) => Promise<Array<{ name: string; matches: boolean }>>,
  ): Promise<string[]> {
    const names = new Set<string>();
    let from = "";
    for (;;) {
      const rows = await page(from);
      const before = names.size;
      for (const row of rows) {
        if (row.matches) names.add(row.name);
      }
      const last = rows[rows.length - 1];
      // `start` is inclusive, so a page that adds nothing new is the end.
      if (!last || !last.matches || names.size === before) {
        return [...names];
      }
      from = last.name;
    }
  }

  private async weigh(names: string[]): Promise<Voter[]> {
    const voters: Voter[] = [];
    for (let i = 0; i < names.length; i += PAGE) {
      const accounts = await this.client.database.getAccounts(names.slice(i, i + PAGE));
      for (const account of accounts) {
        // Recently powered up VESTS do not count for governance yet.
        const delayed: Array<{ val: number | string }> = (account as any).delayed_votes ?? [];
        const ownVests =
          parseFloat(String(account.vesting_shares)) -
          delayed.reduce((sum, d) => sum + Number(d.val), 0) / 1e6;
        // Proxied weight arrives as millionths of VESTS, one entry per proxy level.
        const proxiedVests =
          account.proxied_vsf_votes.reduce((sum: number, v) => sum + Number(v), 0) / 1e6;
        const proxy = account.proxy;
        voters.push({
          account: account.name,
          ownVests,
          proxiedVests,
          weightVests: proxy ? 0 : ownVests + proxiedVests,
          proxy,
        });
      }
    }
    return voters.sort((a, b) => b.weightVests - a.weightVests);
  }
}
