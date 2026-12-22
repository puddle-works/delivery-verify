/**
 * One checked part of a claim, and how a part comes out when its source can't
 * be read.
 *
 * @module
 */
import { oneLine, withoutLogin } from "./exec.ts";

/** The parts a claim can have. */
export const PARTS = [
  "branch",
  "commit",
  "pull request",
  "version",
  "release",
  "installed",
  "request",
  "handoff",
] as const;
/** The name of a part. */
export type PartName = typeof PARTS[number];

/** How a part came out. */
export const VERDICTS = ["confirmed", "contradicted", "unverifiable"] as const;
/** A part's verdict. */
export type Verdict = typeof VERDICTS[number];

/** Facts found, by name. */
export type Evidence = Record<string, string | number>;

/** One part of a claim, checked at its source. */
export interface Part {
  /** Which part. */
  part: PartName;
  /** How it came out. */
  verdict: Verdict;
  /** What was found, or why it can't be told, as one sentence. */
  text: string;
  /** Where it was looked up. */
  source: string;
  /** What was found there. */
  evidence: Evidence;
}

/** Why something can't be told: thrown by whatever reads a source. */
export class Unread extends Error {}

/** What a check found. */
export type Finding = [verdict: Verdict, text: string, evidence?: Evidence];

/** Text a source gave, as it is kept: no login, no control characters. */
export const clean = (text: string, limit: number): string =>
  oneLine(withoutLogin(text), limit);

/**
 * Run one check. Whatever goes wrong in it makes this part unverifiable, with
 * the reason, and no other part.
 */
export async function checked(
  part: PartName,
  source: string,
  subject: string,
  check: () => Promise<Finding>,
): Promise<Part> {
  let found: Finding;
  try {
    found = await check();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    found = ["unverifiable", `${subject}: ${reason}`];
  }
  const [verdict, text, evidence = {}] = found;
  return {
    part,
    verdict,
    text: clean(text, 600),
    source,
    evidence: Object.fromEntries(
      Object.entries(evidence).map(([name, value]) => [
        name,
        typeof value === "string" ? clean(value, 1000) : value,
      ]),
    ),
  };
}
