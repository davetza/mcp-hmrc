import { describe, it, expect, vi, beforeEach } from "vitest";
import type { HmrcContext } from "../src/core/context.js";

// Mock the network primitive — these tests assert the path/version assembly and
// identifier resolution, not the HTTP layer (covered in client.test.ts).
const { apiGetMock } = vi.hoisted(() => ({ apiGetMock: vi.fn() }));
vi.mock("../src/core/client.js", () => ({ apiGet: apiGetMock }));

const {
  getSelfAssessmentBalance,
  getEmploymentIncome,
  getNationalInsurance,
  getStatePensionForecast,
} = await import("../src/core/tools/data.js");

function ctx(overrides: { nino?: string; utr?: string } = {}): HmrcContext {
  return {
    oauthConfig: { environment: "sandbox", nino: overrides.nino, utr: overrides.utr },
  } as unknown as HmrcContext;
}

beforeEach(() => {
  apiGetMock.mockReset();
  apiGetMock.mockResolvedValue({ stub: true });
});

describe("getSelfAssessmentBalance", () => {
  it("interpolates the configured NINO and uses version 2.0", async () => {
    await getSelfAssessmentBalance(ctx({ nino: "AA000000A" }), {});
    expect(apiGetMock).toHaveBeenCalledWith(
      expect.anything(),
      "/accounts/self-assessment/AA000000A/balance",
      "2.0",
    );
  });

  it("an arg-supplied NINO overrides the configured one", async () => {
    await getSelfAssessmentBalance(ctx({ nino: "AA000000A" }), { nino: "BB111111B" });
    expect(apiGetMock.mock.calls[0][1]).toContain("BB111111B");
    expect(apiGetMock.mock.calls[0][1]).not.toContain("AA000000A");
  });

  it("throws a clear error when no NINO is configured or supplied", async () => {
    await expect(getSelfAssessmentBalance(ctx({}), {})).rejects.toThrow(/National Insurance number/);
    expect(apiGetMock).not.toHaveBeenCalled();
  });

  it("includes the payment-lag caveat and the spike note", async () => {
    const r = (await getSelfAssessmentBalance(ctx({ nino: "AA000000A" }), {})) as { notes: string[] };
    expect(r.notes.some((n) => /3.5 business days/.test(n))).toBe(true);
    expect(r.notes.some((n) => /not yet verified/.test(n))).toBe(true);
  });
});

describe("getEmploymentIncome (tax-year keyed)", () => {
  it("interpolates UTR + HMRC tax year and uses version 1.0", async () => {
    await getEmploymentIncome(ctx({ utr: "1234567890" }), { tax_year: "2024/25" });
    expect(apiGetMock).toHaveBeenCalledWith(
      expect.anything(),
      "/individual-employment/sa/1234567890/annual-summary/2024-25",
      "1.0",
    );
  });

  it("throws when no UTR is available", async () => {
    await expect(getEmploymentIncome(ctx({}), { tax_year: "2024/25" })).rejects.toThrow(/UTR/);
    expect(apiGetMock).not.toHaveBeenCalled();
  });

  it("rejects a tax year outside HMRC's available window before calling the API", async () => {
    await expect(getEmploymentIncome(ctx({ utr: "1234567890" }), { tax_year: "2010" })).rejects.toThrow(
      /outside HMRC's available window/,
    );
    expect(apiGetMock).not.toHaveBeenCalled();
  });

  it("anchors the response to the full tax-year range", async () => {
    const r = (await getEmploymentIncome(ctx({ utr: "1234567890" }), { tax_year: "2024/25" })) as {
      taxYear: { hmrc: string; range: string };
    };
    expect(r.taxYear).toEqual({ hmrc: "2024-25", range: "6 April 2024 to 5 April 2025" });
  });
});

describe("getNationalInsurance", () => {
  it("uses version 1.1 and the NI annual-summary path", async () => {
    await getNationalInsurance(ctx({ utr: "1234567890" }), { tax_year: "2024-25" });
    expect(apiGetMock).toHaveBeenCalledWith(
      expect.anything(),
      "/national-insurance/sa/1234567890/annual-summary/2024-25",
      "1.1",
    );
  });
});

describe("getStatePensionForecast (no identifiers needed)", () => {
  it("calls the bare path with no interpolation", async () => {
    await getStatePensionForecast(ctx({}), {});
    expect(apiGetMock).toHaveBeenCalledWith(expect.anything(), "/state-pension/forecast", "1.0");
  });
});
