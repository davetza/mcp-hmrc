import { describe, it, expect } from "vitest";
import { ApiGet, BalanceQuery, TaxYearQuery } from "../src/core/schemas.js";

describe("ApiGet schema", () => {
  it("accepts a normal HMRC path", () => {
    expect(ApiGet.parse({ path: "/national-insurance/sa/1234567890/annual-summary/2025-26" }).path).toContain(
      "/national-insurance",
    );
  });

  it("accepts a path with a query string", () => {
    expect(ApiGet.parse({ path: "/accounts/self-assessment/AA000000A/balance?x=1" }).path).toContain(
      "/balance",
    );
  });

  it("accepts an explicit Accept version", () => {
    expect(ApiGet.parse({ path: "/x/y", version: "2.0" }).version).toBe("2.0");
  });

  it("rejects a malformed version", () => {
    expect(() => ApiGet.parse({ path: "/x", version: "v2" })).toThrow();
  });

  it("rejects a '..' segment in the path", () => {
    expect(() => ApiGet.parse({ path: "/../accounts" })).toThrow(/\.\.|segments/);
  });

  it("rejects a path not starting with /", () => {
    expect(() => ApiGet.parse({ path: "national-insurance" })).toThrow();
  });

  it("allows .. inside the query string (only the path component is checked)", () => {
    expect(() => ApiGet.parse({ path: "/search?q=..%2Ffoo" })).not.toThrow();
  });
});

describe("TaxYearQuery schema", () => {
  it("accepts an empty object (all optional)", () => {
    expect(TaxYearQuery.parse({})).toEqual({});
  });

  it("accepts a tax_year string", () => {
    expect(TaxYearQuery.parse({ tax_year: "2025/26" }).tax_year).toBe("2025/26");
  });

  it("accepts a valid NINO override", () => {
    expect(TaxYearQuery.parse({ nino: "AA000000A" }).nino).toBe("AA000000A");
  });

  it("rejects a malformed NINO", () => {
    expect(() => TaxYearQuery.parse({ nino: "nope" })).toThrow();
  });

  it("accepts a valid 10-digit UTR", () => {
    expect(TaxYearQuery.parse({ utr: "1234567890" }).utr).toBe("1234567890");
  });

  it("rejects a non-10-digit UTR", () => {
    expect(() => TaxYearQuery.parse({ utr: "123" })).toThrow();
  });

  it("rejects unknown keys (strict)", () => {
    expect(() => TaxYearQuery.parse({ surprise: true })).toThrow();
  });
});

describe("BalanceQuery schema", () => {
  it("accepts an empty object", () => {
    expect(BalanceQuery.parse({})).toEqual({});
  });
  it("accepts a NINO override", () => {
    expect(BalanceQuery.parse({ nino: "AB123456C" }).nino).toBe("AB123456C");
  });
  it("rejects unknown keys (strict)", () => {
    expect(() => BalanceQuery.parse({ tax_year: "2025/26" })).toThrow();
  });
});
