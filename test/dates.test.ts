import { describe, it, expect } from "vitest";
import {
  ukTaxYearStart,
  daysAgo,
  todayISO,
  formatISODate,
  parseTaxYear,
  toHmrcTaxYear,
  currentTaxYear,
  formatTaxYearRange,
  isTaxYearInRange,
} from "../src/core/dates.js";

describe("ukTaxYearStart", () => {
  it("returns 6 April of the current tax year when after 6 April", () => {
    expect(ukTaxYearStart(new Date("2026-05-22T12:00:00Z"))).toBe("2026-04-06");
  });

  it("returns previous year's 6 April when before 6 April", () => {
    expect(ukTaxYearStart(new Date("2026-03-15T12:00:00Z"))).toBe("2025-04-06");
  });

  it("boundary: exactly 6 April is the start of the new tax year", () => {
    expect(ukTaxYearStart(new Date("2026-04-06T00:00:00Z"))).toBe("2026-04-06");
  });

  it("boundary: 5 April still belongs to the prior tax year", () => {
    expect(ukTaxYearStart(new Date("2026-04-05T23:59:59Z"))).toBe("2025-04-06");
  });
});

describe("daysAgo", () => {
  it("subtracts days and formats ISO", () => {
    expect(daysAgo(90, new Date("2026-05-22T00:00:00Z"))).toBe("2026-02-21");
  });
  it("handles month boundary", () => {
    expect(daysAgo(1, new Date("2026-03-01T00:00:00Z"))).toBe("2026-02-28");
  });
});

describe("formatISODate / todayISO", () => {
  it("formats with zero-padded month and day", () => {
    expect(formatISODate(new Date("2026-01-05T00:00:00Z"))).toBe("2026-01-05");
  });
  it("todayISO returns YYYY-MM-DD", () => {
    expect(todayISO(new Date("2026-12-31T23:00:00Z"))).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("parseTaxYear", () => {
  it("accepts slash form 2025/26", () => {
    expect(parseTaxYear("2025/26")).toEqual({ startYear: 2025, hmrc: "2025-26" });
  });
  it("accepts dash form 2025-26", () => {
    expect(parseTaxYear("2025-26").hmrc).toBe("2025-26");
  });
  it("accepts full end year 2025/2026", () => {
    expect(parseTaxYear("2025/2026").hmrc).toBe("2025-26");
  });
  it("accepts a bare start year 2025", () => {
    expect(parseTaxYear("2025").hmrc).toBe("2025-26");
  });
  it("trims surrounding whitespace", () => {
    expect(parseTaxYear("  2025/26 ").hmrc).toBe("2025-26");
  });
  it("rejects a mismatched end year (2025/27)", () => {
    expect(() => parseTaxYear("2025/27")).toThrow(/one more/);
  });
  it("rejects garbage", () => {
    expect(() => parseTaxYear("last year")).toThrow(/Invalid tax year/);
  });
  it("handles century boundary 1999/00", () => {
    expect(parseTaxYear("1999-00").hmrc).toBe("1999-00");
  });
});

describe("toHmrcTaxYear", () => {
  it("zero-pads the end year", () => {
    expect(toHmrcTaxYear(2009)).toBe("2009-10");
    expect(toHmrcTaxYear(1999)).toBe("1999-00");
  });
});

describe("currentTaxYear", () => {
  it("derives the HMRC form from the boundary", () => {
    expect(currentTaxYear(new Date("2026-05-22T12:00:00Z"))).toEqual({
      startYear: 2026,
      hmrc: "2026-27",
    });
  });
  it("uses the prior year before 6 April", () => {
    expect(currentTaxYear(new Date("2026-02-01T12:00:00Z")).hmrc).toBe("2025-26");
  });
});

describe("formatTaxYearRange", () => {
  it("renders the full 6 April → 5 April range", () => {
    expect(formatTaxYearRange({ startYear: 2025, hmrc: "2025-26" })).toBe(
      "6 April 2025 to 5 April 2026",
    );
  });
});

describe("isTaxYearInRange", () => {
  const now = new Date("2026-05-22T12:00:00Z"); // current tax year = 2026-27
  it("accepts the current tax year", () => {
    expect(isTaxYearInRange({ startYear: 2026, hmrc: "2026-27" }, now)).toBe(true);
  });
  it("accepts six years back", () => {
    expect(isTaxYearInRange({ startYear: 2020, hmrc: "2020-21" }, now)).toBe(true);
  });
  it("rejects seven years back (out of window)", () => {
    expect(isTaxYearInRange({ startYear: 2019, hmrc: "2019-20" }, now)).toBe(false);
  });
  it("rejects a future tax year", () => {
    expect(isTaxYearInRange({ startYear: 2027, hmrc: "2027-28" }, now)).toBe(false);
  });
});
