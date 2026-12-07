/**
 * Response contract for every tool that returns tax data.
 *
 * UX rules this enforces (from the Gate 1 ux-researcher review):
 *  - SANDBOX data must be unmistakable. Sandbox responses lead with a banner;
 *    a plausible test figure must never be mistaken for real tax owed.
 *  - Every figure is anchored to its full tax-year range ("6 April 2025 to
 *    5 April 2026"), not just "2025-26".
 *  - A figure's status (final / based on a submitted return / HMRC-calculated
 *    for an open year / payment-on-account) is stated, never implied.
 *  - A retrieval timestamp + a standing note that recent payments take a few
 *    days to appear, so a just-paid bill isn't read as still outstanding.
 *  - Money values pass through untouched — never coerce missing/unknown to 0.
 */

import type { HmrcEnvironment } from "./config.js";
import type { TaxYear } from "./dates.js";
import { formatTaxYearRange } from "./dates.js";

export type FigureStatus =
  | "final"
  | "based-on-submitted-return"
  | "hmrc-calculated-open-year"
  | "payment-on-account"
  | "informational";

/** Standing caveat for any balance/payment figure. */
export const PAYMENT_LAG_NOTE =
  "If you have paid recently, it may not yet appear — HMRC can take 3–5 business days to allocate a payment.";

/** Disclaimer surfaced by the status/lifecycle tool, not repeated per response. */
export const NOT_ADVICE_NOTE =
  "Informational only — this reads your HMRC account and is not professional tax advice. Confirm anything you act on with HMRC or an accountant.";

export interface WrapOptions {
  environment: HmrcEnvironment;
  taxYear?: TaxYear;
  status?: FigureStatus;
  /** Extra caveats specific to this figure (e.g. PAYMENT_LAG_NOTE). */
  notes?: string[];
  now?: Date;
}

export interface WrappedResponse {
  environment: HmrcEnvironment;
  /** Leading banner — the first thing the model should relay to the user. */
  notice: string;
  taxYear?: { hmrc: string; range: string };
  status?: FigureStatus;
  retrievedAt: string;
  notes: string[];
  data: unknown;
}

function notice(environment: HmrcEnvironment): string {
  return environment === "sandbox"
    ? "SANDBOX DATA — these are HMRC test figures, NOT your real tax account. Do not act on them."
    : "Live HMRC data for your account.";
}

/**
 * Wrap a tool's data payload with the response contract. Tools should return
 * the result of this from their handler.
 */
export function wrap(data: unknown, opts: WrapOptions): WrappedResponse {
  const now = opts.now ?? new Date();
  return {
    environment: opts.environment,
    notice: notice(opts.environment),
    ...(opts.taxYear
      ? { taxYear: { hmrc: opts.taxYear.hmrc, range: formatTaxYearRange(opts.taxYear) } }
      : {}),
    ...(opts.status ? { status: opts.status } : {}),
    retrievedAt: now.toISOString(),
    notes: opts.notes ?? [],
    data,
  };
}
