/**
 * HMRC OAuth + API configuration for the current deployment.
 *
 * Both the local stdio MCP and the Cloudflare Worker construct an HmrcConfig
 * from environment / secrets and pass it into the core client.
 *
 * "Government Gateway" is only the identity layer: the user signs in with their
 * Government Gateway credentials at the HMRC authorize endpoint, and we receive
 * an OAuth 2.0 token used to call the individual HMRC Developer Hub APIs.
 */

import type { FphConfig } from "./fph.js";

export type HmrcEnvironment = "sandbox" | "production";

export interface HmrcConfig {
  clientId: string;
  clientSecret: string;
  /**
   * Redirect URI registered against this HMRC application. Must match the URI
   * sent to the HMRC authorize endpoint exactly.
   */
  redirectUri: string;
  /** sandbox (test data) or production (real taxpayer data). */
  environment: HmrcEnvironment;
  /** Space-delimited OAuth scopes requested at /authorize. */
  scopes: string[];
  /**
   * Single-tenant taxpayer identifiers. In sandbox these are the HMRC test
   * user's generated values; in production they are the user's real NINO/UTR.
   * Sensitive PII — supplied via secrets, never logged.
   */
  nino?: string;
  utr?: string;
  /** Fraud-prevention header identity (operator-supplied; HMRC validates it). */
  fph: FphConfig;
}

interface HmrcUrls {
  /** Base for all data API calls. */
  apiBase: string;
  /** OAuth authorize endpoint (Government Gateway sign-in front-door). */
  authorizeUrl: string;
  /** OAuth token endpoint (code exchange + refresh). */
  tokenUrl: string;
}

const URLS: Record<HmrcEnvironment, HmrcUrls> = {
  sandbox: {
    apiBase: "https://test-api.service.hmrc.gov.uk",
    authorizeUrl: "https://test-www.tax.service.gov.uk/oauth/authorize",
    tokenUrl: "https://test-api.service.hmrc.gov.uk/oauth/token",
  },
  production: {
    apiBase: "https://api.service.hmrc.gov.uk",
    authorizeUrl: "https://www.tax.service.gov.uk/oauth/authorize",
    tokenUrl: "https://api.service.hmrc.gov.uk/oauth/token",
  },
};

export function hmrcUrls(env: HmrcEnvironment): HmrcUrls {
  return URLS[env];
}

/** Origin (scheme+host) of the data API for the given environment — SSRF guard anchor. */
export function hmrcApiOrigin(env: HmrcEnvironment): string {
  return new URL(URLS[env].apiBase).origin;
}

/**
 * Default read-only scopes — only those a v1 tool actually uses, to keep the
 * granted surface minimal. The tax-code and state-pension spikes would need
 * additional scopes (e.g. read:individual-paye) once their endpoints are
 * confirmed; add them here only when those tools go live.
 */
export const DEFAULT_SCOPES: readonly string[] = [
  "read:self-assessment",
  "read:individual-income",
  "read:individual-employment",
  "read:national-insurance",
];

/**
 * Which taxpayer identifier(s) / tax year an API path needs interpolated.
 */
export type PathParam = "nino" | "utr" | "taxYear";

/**
 * Specification for one HMRC API endpoint a tool calls.
 *
 * `confidence`:
 *  - "confirmed" — path + version verified against the live HMRC catalogue.
 *  - "spike"     — best-known shape; MUST be verified against the live sandbox
 *                  (and Test FPH validator) before being relied upon. The
 *                  `hmrc_api_get` escape hatch can call a corrected path
 *                  immediately without a code change.
 */
export interface HmrcApiSpec {
  /** Path template, leading slash, relative to apiBase. Placeholders: {nino} {utr} {taxYear}. */
  pathTemplate: string;
  /** HMRC Accept version → `Accept: application/vnd.hmrc.<version>+json`. */
  version: string;
  /** Identifiers the template requires. */
  needs: PathParam[];
  confidence: "confirmed" | "spike";
  /** Human note about the endpoint / caveats surfaced in tool output. */
  note?: string;
}

/**
 * Central registry of the endpoints the v1 tools call. Kept in one place so a
 * verification pass against the live sandbox can correct paths/versions without
 * touching tool logic. Tax-year placeholder uses HMRC's `YYYY-YY` form (e.g.
 * `2025-26`).
 */
export const HMRC_APIS = {
  selfAssessmentBalance: {
    pathTemplate: "/accounts/self-assessment/{nino}/balance",
    version: "2.0",
    needs: ["nino"],
    confidence: "spike",
    note: "View Self Assessment Account — balance split into overdue/payable/pending.",
  },
  employmentIncome: {
    pathTemplate: "/individual-employment/sa/{utr}/annual-summary/{taxYear}",
    version: "1.0",
    needs: ["utr", "taxYear"],
    confidence: "spike",
    note: "Individual Employment — employer-reported income for the tax year.",
  },
  individualIncome: {
    pathTemplate: "/individual-income/sa/{utr}/annual-summary/{taxYear}",
    version: "1.2",
    needs: ["utr", "taxYear"],
    confidence: "spike",
    note: "Individual Income — Self Assessment income summary for the tax year.",
  },
  nationalInsurance: {
    pathTemplate: "/national-insurance/sa/{utr}/annual-summary/{taxYear}",
    version: "1.1",
    needs: ["utr", "taxYear"],
    confidence: "spike",
    note: "National Insurance — Class 1/2/4 figures for the tax year.",
  },
  taxCalculation: {
    pathTemplate: "/individuals/calculations/{nino}/self-assessment/{taxYear}",
    version: "8.0",
    needs: ["nino", "taxYear"],
    confidence: "spike",
    note: "Individual Calculations (MTD) — list/trigger calculations for the tax year.",
  },
  // The following two have no confirmed clean individual-API endpoint. They are
  // intentional spikes: the tool reports the uncertainty rather than fabricating
  // a figure. Confirm against the live catalogue before promising data.
  taxCode: {
    pathTemplate: "/individual-paye/sa/{utr}/tax-code/{taxYear}",
    version: "1.0",
    needs: ["utr", "taxYear"],
    confidence: "spike",
    note: "Tax code — UNCONFIRMED endpoint. Tax code may not be exposed by the individual HMRC APIs; verify before relying on it.",
  },
  statePensionForecast: {
    pathTemplate: "/state-pension/forecast",
    version: "1.0",
    needs: [],
    confidence: "spike",
    note: "State Pension forecast — UNCONFIRMED. Likely a DWP service, not the HMRC individual-API set; verify before relying on it.",
  },
} satisfies Record<string, HmrcApiSpec>;

export type HmrcApiName = keyof typeof HMRC_APIS;
