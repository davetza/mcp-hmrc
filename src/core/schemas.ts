import { z } from "zod";

export const NoArgs = z.object({}).strict();

const NinoOverride = z
  .string()
  .regex(/^[A-Za-z]{2}\d{6}[A-Za-z]?$/, "NINO must look like 'AA000000A'.")
  .optional()
  .describe(
    "Override the configured National Insurance number. Normally omit — the single-tenant NINO comes from config (in sandbox, the HMRC test user's NINO).",
  );

const UtrOverride = z
  .string()
  .regex(/^\d{10}$/, "UTR must be 10 digits.")
  .optional()
  .describe(
    "Override the configured Self Assessment UTR. Normally omit — the single-tenant UTR comes from config (in sandbox, the HMRC test user's UTR).",
  );

const TaxYearArg = z
  .string()
  .optional()
  .describe(
    "Tax year, e.g. '2025/26' or '2025-26'. The UK tax year runs 6 April to 5 April. Defaults to the current tax year.",
  );

/** For tools keyed by tax year (income, NI, calculations, tax code). */
export const TaxYearQuery = z
  .object({ tax_year: TaxYearArg, nino: NinoOverride, utr: UtrOverride })
  .strict();

/** For the Self Assessment balance (account-level, not tax-year-scoped). */
export const BalanceQuery = z.object({ nino: NinoOverride }).strict();

export const ApiGet = z
  .object({
    path: z
      .string()
      .regex(
        /^\/[A-Za-z0-9_\-./?=&,%{}]+$/,
        "Path must start with '/' and contain only URL-safe characters.",
      )
      // Reject any `..` segment so a path can't escape to another origin/path
      // the token scope may not cover. Defense-in-depth: src/core/client.ts
      // resolveHmrcUrl() also re-parses and verifies the HMRC origin.
      .refine((p) => !p.split(/[?#]/, 1)[0].split("/").includes(".."), {
        message: "Path must not contain '..' segments.",
      })
      .describe(
        "HMRC API path with leading slash, relative to the environment API base. Example: '/national-insurance/sa/1234567890/annual-summary/2025-26'.",
      ),
    version: z
      .string()
      .regex(/^\d+\.\d+$/, "Version must be like '1.0'.")
      .optional()
      .describe("HMRC Accept version → Accept: application/vnd.hmrc.<version>+json. Defaults to '1.0'."),
  })
  .strict();

export type TaxYearQueryInput = z.infer<typeof TaxYearQuery>;
export type BalanceQueryInput = z.infer<typeof BalanceQuery>;
export type ApiGetInput = z.infer<typeof ApiGet>;
