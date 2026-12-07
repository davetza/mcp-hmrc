import { apiGet } from "../client.js";
import type { HmrcContext } from "../context.js";
import type { ApiGetInput } from "../schemas.js";
import { wrap } from "../response.js";

/**
 * Escape hatch: GET any HMRC API path with an explicit Accept version. Lets a
 * verified-but-not-yet-wired endpoint be called without a code change — useful
 * while the dedicated tools' paths are confirmed against the live catalogue.
 * Read-only; no write surface exists.
 */
export async function apiGetEscape(ctx: HmrcContext, input: ApiGetInput): Promise<unknown> {
  const path = input.path.startsWith("/") ? input.path : `/${input.path}`;
  const data = await apiGet<unknown>(ctx, path, input.version ?? "1.0");
  return wrap(data, {
    environment: ctx.oauthConfig.environment,
    status: "informational",
    notes: ["Raw HMRC response from the generic escape hatch — not shape-validated by this server."],
  });
}
