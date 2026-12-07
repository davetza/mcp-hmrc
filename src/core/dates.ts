/**
 * UK tax year helpers.
 *
 * The UK personal tax year runs 6 April → 5 April. HMRC APIs identify a tax
 * year in `YYYY-YY` form (e.g. "2025-26"), and every figure we surface must be
 * anchored to its full date range so the user is never confused about which
 * period a number covers (a recurring source of Self Assessment confusion).
 */

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function formatISODate(d: Date): string {
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function ukTaxYearStart(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  // Month is 0-indexed; April = 3. Tax year boundary is the 6th.
  const boundary = new Date(Date.UTC(year, 3, 6));
  const startYear = now.getTime() >= boundary.getTime() ? year : year - 1;
  return `${startYear}-04-06`;
}

export function daysAgo(n: number, now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setUTCDate(d.getUTCDate() - n);
  return formatISODate(d);
}

export function todayISO(now: Date = new Date()): string {
  return formatISODate(now);
}

// ---------------------------------------------------------------------------
// Tax-year identifiers
// ---------------------------------------------------------------------------

/** Normalized tax year, e.g. { startYear: 2025, hmrc: "2025-26" }. */
export interface TaxYear {
  /** Calendar year the tax year starts in (6 April of this year). */
  startYear: number;
  /** HMRC path form, e.g. "2025-26". */
  hmrc: string;
}

/**
 * Parse a user-supplied tax year. Accepts the common forms people type:
 *   "2025/26", "2025-26", "2025/2026", "2025-2026", "2025".
 * The trailing year must be exactly one more than the start year (rejects
 * "2025/27"). Returns the canonical TaxYear or throws on a malformed value.
 */
export function parseTaxYear(input: string): TaxYear {
  const trimmed = input.trim();
  const m = /^(\d{4})(?:\s*[/-]\s*(\d{2}|\d{4}))?$/.exec(trimmed);
  if (!m) {
    throw new Error(
      `Invalid tax year "${input}". Use a form like "2025/26", "2025-26", or "2025".`,
    );
  }
  const startYear = Number.parseInt(m[1], 10);
  if (m[2] !== undefined) {
    const endRaw = m[2];
    let endYear: number;
    if (endRaw.length === 2) {
      // Expand the two-digit end into the same century as the start, rolling
      // over when it crosses a century boundary (e.g. 1999 + "00" → 2000).
      endYear = Math.floor(startYear / 100) * 100 + Number.parseInt(endRaw, 10);
      if (endYear < startYear) endYear += 100;
    } else {
      endYear = Number.parseInt(endRaw, 10);
    }
    if (endYear !== startYear + 1) {
      throw new Error(
        `Invalid tax year "${input}": the end year must be one more than the start year.`,
      );
    }
  }
  return { startYear, hmrc: toHmrcTaxYear(startYear) };
}

/** Format a start year as HMRC `YYYY-YY`, e.g. 2025 → "2025-26". */
export function toHmrcTaxYear(startYear: number): string {
  const endTwo = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endTwo}`;
}

/** The tax year that contains `now`. */
export function currentTaxYear(now: Date = new Date()): TaxYear {
  const startYear = Number.parseInt(ukTaxYearStart(now).slice(0, 4), 10);
  return { startYear, hmrc: toHmrcTaxYear(startYear) };
}

const APRIL = "April";

/** Human range for a tax year, e.g. "6 April 2025 to 5 April 2026". */
export function formatTaxYearRange(ty: TaxYear): string {
  return `6 ${APRIL} ${ty.startYear} to 5 ${APRIL} ${ty.startYear + 1}`;
}

/**
 * Is the given tax year within HMRC's available window (current + prior 6)?
 * Older years (and the not-yet-started future) return false so tools can say
 * "out of available range" instead of returning an empty/zero result.
 */
export function isTaxYearInRange(ty: TaxYear, now: Date = new Date()): boolean {
  const current = currentTaxYear(now).startYear;
  return ty.startYear <= current && ty.startYear >= current - 6;
}
