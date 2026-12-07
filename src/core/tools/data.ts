/**
 * The read-only HMRC data tools.
 *
 * Each tool resolves a centrally-defined HmrcApiSpec (config.HMRC_APIS) into a
 * concrete path (interpolating NINO / UTR / tax year), calls the versioned API
 * through the core client (which injects OAuth + fraud-prevention headers), and
 * returns the data wrapped in the response contract (response.wrap).
 *
 * No write surface exists anywhere — read-only by construction.
 */

import { apiGet } from "../client.js";
import { HMRC_APIS, type HmrcApiName, type PathParam } from "../config.js";
import type { HmrcContext } from "../context.js";
import {
  currentTaxYear,
  isTaxYearInRange,
  parseTaxYear,
  type TaxYear,
} from "../dates.js";
import { PAYMENT_LAG_NOTE, wrap, type FigureStatus, type WrappedResponse } from "../response.js";

export interface DataToolArgs {
  tax_year?: string;
  nino?: string;
  utr?: string;
}

function resolveNino(ctx: HmrcContext, args: DataToolArgs): string {
  const nino = args.nino ?? ctx.oauthConfig.nino;
  if (!nino) {
    throw new Error(
      "No National Insurance number is configured. Set HMRC_NINO (in sandbox, the test user's NINO) or pass `nino`.",
    );
  }
  return nino;
}

function resolveUtr(ctx: HmrcContext, args: DataToolArgs): string {
  const utr = args.utr ?? ctx.oauthConfig.utr;
  if (!utr) {
    throw new Error(
      "No Self Assessment UTR is configured. Set HMRC_UTR (in sandbox, the test user's UTR) or pass `utr`.",
    );
  }
  return utr;
}

function resolveTaxYear(args: DataToolArgs): TaxYear {
  return args.tax_year ? parseTaxYear(args.tax_year) : currentTaxYear();
}

/**
 * Resolve a spec into a path + tax year, call the API, and wrap the result.
 */
async function callSpec(
  ctx: HmrcContext,
  apiName: HmrcApiName,
  args: DataToolArgs,
  status: FigureStatus,
  extraNotes: string[] = [],
): Promise<WrappedResponse> {
  const spec = HMRC_APIS[apiName];
  const needs = spec.needs as readonly PathParam[];
  let path = spec.pathTemplate;
  let taxYear: TaxYear | undefined;

  if (needs.includes("nino")) {
    path = path.replace("{nino}", encodeURIComponent(resolveNino(ctx, args)));
  }
  if (needs.includes("utr")) {
    path = path.replace("{utr}", encodeURIComponent(resolveUtr(ctx, args)));
  }
  if (needs.includes("taxYear")) {
    taxYear = resolveTaxYear(args);
    if (!isTaxYearInRange(taxYear)) {
      throw new Error(
        `Tax year ${taxYear.hmrc} is outside HMRC's available window (the current tax year plus the prior 6).`,
      );
    }
    path = path.replace("{taxYear}", taxYear.hmrc);
  }

  const data = await apiGet<unknown>(ctx, path, spec.version);

  const notes = [...extraNotes];
  if (spec.confidence === "spike") {
    notes.push(
      `Endpoint not yet verified against the live HMRC catalogue${spec.note ? ` (${spec.note})` : ""}. Treat the response shape as provisional until confirmed against the sandbox.`,
    );
  }

  return wrap(data, {
    environment: ctx.oauthConfig.environment,
    taxYear,
    status,
    notes,
  });
}

export function getSelfAssessmentBalance(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "selfAssessmentBalance", args, "informational", [
    PAYMENT_LAG_NOTE,
    "Read the breakdown carefully: 'overdue' is past its deadline, 'payable' is due now, 'pending' is due later. Payments on account (due 31 January and 31 July) are advance payments toward a future liability, not a final amount owed.",
  ]);
}

export function getEmploymentIncome(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "employmentIncome", args, "based-on-submitted-return");
}

export function getIndividualIncome(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "individualIncome", args, "based-on-submitted-return");
}

export function getNationalInsurance(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "nationalInsurance", args, "informational");
}

export function getTaxCalculation(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "taxCalculation", args, "hmrc-calculated-open-year", [
    "If this tax year's return has not been filed, this is an HMRC calculation/estimate and will change when the return is submitted and processed.",
  ]);
}

export function getTaxCode(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "taxCode", args, "informational");
}

export function getStatePensionForecast(ctx: HmrcContext, args: DataToolArgs) {
  return callSpec(ctx, "statePensionForecast", args, "informational");
}
