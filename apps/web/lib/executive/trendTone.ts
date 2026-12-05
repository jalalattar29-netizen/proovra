/**
 * OA-28 — WHAT A TREND MEANS, PER METRIC.
 *
 * The tenant Executive Dashboard coloured every upward trend green and every
 * downward one red. Direction is arithmetic; whether it is good news depends
 * on the metric. A rising job-failure rate was green. So were rising blocked
 * calls and rising budget breaches, and a falling failure rate was red.
 *
 * Three meanings, and the default is the careful one:
 *
 *   HIGHER_IS_BETTER   a success / accuracy / availability measure.
 *   LOWER_IS_BETTER    a failure, breach, refusal or delay measure.
 *   NEUTRAL            a volume or a cost. More captures, more storage, more
 *                      spend: none of these is good or bad by itself. Cost in
 *                      particular is neutral UNLESS budget context says
 *                      otherwise — a rise while a budget is breached is bad.
 *
 * The tone is carried in WORDS as well as colour (`trendToneLabel`), so it
 * does not depend on telling green from red.
 */

export type TrendDirectionValue = "UP" | "DOWN" | "STABLE";
export type TrendMeaning = "HIGHER_IS_BETTER" | "LOWER_IS_BETTER" | "NEUTRAL";
export type TrendTone = "GOOD" | "BAD" | "NEUTRAL";

/**
 * Every trend tile on /executive, by its label. A tile whose label is not
 * here is NEUTRAL (and a test fails, so the omission is a decision somebody
 * has to make rather than an accident).
 */
export const EXECUTIVE_TREND_MEANING: Readonly<Record<string, TrendMeaning>> = {
  // Capture
  Captures: "NEUTRAL",
  "Capture success rate %": "HIGHER_IS_BETTER",
  // A channel share, not a quality measure.
  "Mobile-app sealed %": "NEUTRAL",
  "Mobile-app captures": "NEUTRAL",
  // Review
  Reviewed: "NEUTRAL",
  // An approval rate is an outcome mix, not a score.
  "Approval rate %": "NEUTRAL",
  "QC accuracy %": "HIGHER_IS_BETTER",
  "Avg review duration ms": "LOWER_IS_BETTER",
  // Evidence
  "Total evidence": "NEUTRAL",
  "Storage bytes": "NEUTRAL",
  // Verification
  Verifications: "NEUTRAL",
  "Public verify views": "NEUTRAL",
  "Success rate %": "HIGHER_IS_BETTER",
  // AI intelligence
  "Provider calls": "NEUTRAL",
  "Estimated cost USD": "NEUTRAL",
  Corrections: "NEUTRAL",
  "Avg provider confidence": "HIGHER_IS_BETTER",
  // SLA / reliability
  "Job failure rate %": "LOWER_IS_BETTER",
  "Provider availability %": "HIGHER_IS_BETTER",
  // Cost governance
  "Total cost USD": "NEUTRAL",
  "Blocked calls": "LOWER_IS_BETTER",
  "Budget breaches": "LOWER_IS_BETTER",
  // Correction lifecycle — counts of activity.
  Created: "NEUTRAL",
  Accepted: "NEUTRAL",
  Reverted: "NEUTRAL",
  Superseded: "NEUTRAL",
};

/** The cost tiles: neutral by themselves, bad when rising under a breached budget. */
export const EXECUTIVE_COST_TREND_LABELS: ReadonlySet<string> = new Set([
  "Estimated cost USD",
  "Total cost USD",
]);

export function trendMeaningFor(label: string): TrendMeaning {
  return EXECUTIVE_TREND_MEANING[label] ?? "NEUTRAL";
}

/**
 * The tone of one movement.
 *
 * `budgetBreached` is the budget context for a COST tile: breaches recorded in
 * the current window. It is ignored for every other tile.
 */
export function trendTone(input: {
  label: string;
  direction: TrendDirectionValue;
  budgetBreached?: boolean;
}): TrendTone {
  if (input.direction === "STABLE") return "NEUTRAL";
  const meaning = trendMeaningFor(input.label);
  if (meaning === "HIGHER_IS_BETTER") return input.direction === "UP" ? "GOOD" : "BAD";
  if (meaning === "LOWER_IS_BETTER") return input.direction === "DOWN" ? "GOOD" : "BAD";
  if (
    EXECUTIVE_COST_TREND_LABELS.has(input.label) &&
    input.direction === "UP" &&
    input.budgetBreached === true
  ) {
    return "BAD";
  }
  return "NEUTRAL";
}

export const TREND_TONE_COLOR: Readonly<Record<TrendTone, string>> = {
  GOOD: "#15803d",
  BAD: "#b91c1c",
  NEUTRAL: "#475569",
};

/** The tone in words, for the tile and for assistive technology. */
export function trendToneLabel(tone: TrendTone, direction: TrendDirectionValue): string {
  if (direction === "STABLE") return "No change";
  const moved = direction === "UP" ? "Up" : "Down";
  if (tone === "GOOD") return `${moved} — improving`;
  if (tone === "BAD") return `${moved} — worsening`;
  return `${moved} — neither good nor bad by itself`;
}
