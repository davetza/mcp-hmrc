import { z, ZodError } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

import type { HmrcContext } from "./context.js";
import {
  HmrcAuthError,
  HmrcNotAuthorizedError,
  HmrcNotFoundError,
  HmrcRateLimitError,
  HmrcUpstreamError,
} from "./client.js";

import { ApiGet, BalanceQuery, NoArgs, TaxYearQuery } from "./schemas.js";

import { hmrcStatus } from "./tools/lifecycle.js";
import { apiGetEscape } from "./tools/generic.js";
import {
  getEmploymentIncome,
  getIndividualIncome,
  getNationalInsurance,
  getSelfAssessmentBalance,
  getStatePensionForecast,
  getTaxCalculation,
  getTaxCode,
} from "./tools/data.js";

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  invoke: (rawArgs: unknown) => Promise<unknown>;
}

export interface ToolListing {
  name: string;
  description: string;
  inputSchema: object;
}

function tool<TSchema extends z.ZodTypeAny>(def: {
  name: string;
  description: string;
  schema: TSchema;
  handler: (input: z.infer<TSchema>) => Promise<unknown>;
}): ToolDef {
  return {
    name: def.name,
    description: def.description,
    schema: def.schema,
    invoke: async (rawArgs) => {
      const parsed = def.schema.parse(rawArgs ?? {});
      return def.handler(parsed);
    },
  };
}

/**
 * Build the full tool registry for a deployment. All tools are READ-ONLY —
 * there is no write/file/pay surface anywhere.
 *
 * `authorizeHandler` is target-specific:
 *  - Local stdio: runs the browser-mediated Government Gateway OAuth flow and
 *    returns success + expiry.
 *  - Worker: returns the public /authorize URL the user must visit.
 */
export function buildToolRegistry(
  ctx: HmrcContext,
  authorizeHandler: () => Promise<unknown>,
): ToolDef[] {
  return [
    tool({
      name: "hmrc_status",
      description:
        "Report the environment (sandbox/production), whether the deployment is authorized with HMRC, when the access token expires, and the granted scopes. Does not refresh. Includes the informational-only disclaimer.",
      schema: NoArgs,
      handler: async () => hmrcStatus(ctx),
    }),
    tool({
      name: "hmrc_authorize",
      description:
        "Begin the HMRC OAuth flow (sign in with Government Gateway). On local stdio this opens a browser and blocks until the callback fires. On the Cloudflare Worker this returns the URL to visit (admin-gated; only the operator can complete it).",
      schema: NoArgs,
      handler: async () => authorizeHandler(),
    }),
    tool({
      name: "hmrc_get_self_assessment_balance",
      description:
        "Self Assessment account balance: overdue / payable / pending amounts and payments on account (due 31 January and 31 July). Account-level, not tax-year-scoped. Always read the breakdown — never a single 'balance' figure.",
      schema: BalanceQuery,
      handler: async (input) => getSelfAssessmentBalance(ctx, input),
    }),
    tool({
      name: "hmrc_get_employment_income",
      description:
        "Employer-reported employment income and tax paid for a tax year (Self Assessment). Defaults to the current UK tax year (6 April–5 April).",
      schema: TaxYearQuery,
      handler: async (input) => getEmploymentIncome(ctx, input),
    }),
    tool({
      name: "hmrc_get_individual_income",
      description:
        "Self Assessment income summary for a tax year. Defaults to the current UK tax year.",
      schema: TaxYearQuery,
      handler: async (input) => getIndividualIncome(ctx, input),
    }),
    tool({
      name: "hmrc_get_national_insurance",
      description:
        "National Insurance summary (Class 1/2/4 figures) for a tax year. Defaults to the current UK tax year.",
      schema: TaxYearQuery,
      handler: async (input) => getNationalInsurance(ctx, input),
    }),
    tool({
      name: "hmrc_get_tax_calculation",
      description:
        "Self Assessment tax calculation for a tax year (Making Tax Digital). If the return is not yet filed, this is an HMRC estimate that changes once submitted. Defaults to the current UK tax year.",
      schema: TaxYearQuery,
      handler: async (input) => getTaxCalculation(ctx, input),
    }),
    tool({
      name: "hmrc_get_tax_code",
      description:
        "Current tax code for a tax year. NOTE: the underlying HMRC endpoint is unconfirmed and may be unavailable via the individual APIs — the response flags this.",
      schema: TaxYearQuery,
      handler: async (input) => getTaxCode(ctx, input),
    }),
    tool({
      name: "hmrc_get_state_pension_forecast",
      description:
        "State Pension forecast / qualifying years. NOTE: this likely lives in a separate (DWP) service rather than the HMRC individual APIs — the response flags this as unconfirmed.",
      schema: NoArgs,
      handler: async () => getStatePensionForecast(ctx, {}),
    }),
    tool({
      name: "hmrc_api_get",
      description:
        "Escape hatch: GET any HMRC API path (relative to the environment API base) with an explicit Accept version. Read-only; this MCP exposes no write operations. Use this to call a verified endpoint not yet wired into a dedicated tool.",
      schema: ApiGet,
      handler: async (input) => apiGetEscape(ctx, input),
    }),
  ];
}

/** MCP-compatible tool descriptions (for tools/list responses). */
export function describeTools(tools: ToolDef[]): ToolListing[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: zodToJsonSchema(t.schema, { target: "openApi3" }) as object,
  }));
}

/** Wrap a tool invocation and convert thrown errors into MCP isError payloads. */
export async function invokeToolAsMcpResult(
  tools: ToolDef[],
  name: string,
  rawArgs: unknown,
  logger: { error: (m: string) => void },
): Promise<{ content: { type: "text"; text: string }[]; isError?: true }> {
  const def = tools.find((t) => t.name === name);
  if (!def) {
    return errorPayload(`Unknown tool: ${name}`);
  }
  try {
    const result = await def.invoke(rawArgs);
    return successPayload(result);
  } catch (err) {
    logger.error(`Tool ${name} failed: ${err instanceof Error ? err.message : String(err)}`);
    return classifyError(err);
  }
}

function errorPayload(
  message: string,
  hint?: string,
): { content: { type: "text"; text: string }[]; isError: true } {
  const body: Record<string, string> = { error: message };
  if (hint) body.hint = hint;
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}

function successPayload(value: unknown): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

function classifyError(err: unknown): { content: { type: "text"; text: string }[]; isError: true } {
  if (err instanceof HmrcNotAuthorizedError) {
    return errorPayload(err.message, "Run hmrc_authorize to sign in with Government Gateway.");
  }
  if (err instanceof HmrcAuthError) {
    return errorPayload(err.message, "Run hmrc_authorize to re-authenticate (tokens last up to 18 months).");
  }
  if (err instanceof HmrcNotFoundError) {
    return errorPayload(
      err.message,
      "Check you are enrolled in the relevant scheme (e.g. Making Tax Digital for Income Tax) and that data exists for the requested tax year.",
    );
  }
  if (err instanceof HmrcRateLimitError) {
    return errorPayload(
      err.message,
      err.retryAfterSeconds
        ? `Wait ${err.retryAfterSeconds} seconds before retrying.`
        : "Wait at least 60 seconds before retrying.",
    );
  }
  if (err instanceof HmrcUpstreamError) {
    return errorPayload(err.message);
  }
  if (err instanceof ZodError) {
    return errorPayload(
      `Invalid tool input: ${err.issues.map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`).join("; ")}`,
    );
  }
  if (err instanceof Error) {
    return errorPayload(err.message);
  }
  return errorPayload(String(err));
}
