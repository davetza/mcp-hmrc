import { Hono } from "hono";
import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";

import type { Env } from "../env.js";
import { errorPage, successPage } from "../html.js";
import { consoleLogger } from "../log.js";
import { buildContext } from "../buildContext.js";
import { buildAuthorizeURL } from "../../../src/core/hmrcAuth.js";
import { createSignedState } from "../upstream/signedState.js";

import { adminRequiredPage, consentPage } from "./consent.js";
import { checkAdminSecret, redactAdminParam } from "./adminGate.js";
import { handleHmrcCallback } from "./hmrcCallback.js";

/**
 * defaultHandler for @cloudflare/workers-oauth-provider.
 *
 * Two distinct OAuth dances live here:
 *
 *  OUTER (MCP client ↔ this Worker), library-mediated:
 *   - GET  /authorize           → consent screen (admin-gated)
 *   - POST /authorize           → completeAuthorization (admin-gated)
 *
 *  INNER (this Worker ↔ HMRC, via Government Gateway), our own:
 *   - GET  /oauth/hmrc/start     → admin-gated; redirects to HMRC authorize
 *   - GET  /oauth/hmrc/callback  → HMRC redirects back; we exchange + store
 *
 * The library itself owns the .well-known metadata, /oauth/token, /oauth/register.
 * Anything matching `apiRoute` (/mcp) bypasses this handler entirely.
 */

interface ExtendedEnv extends Env {
  OAUTH_PROVIDER: OAuthHelpers;
}

const app = new Hono<{ Bindings: ExtendedEnv }>();

// ============================================================
// GET /authorize — render consent screen (admin-gated)
// ============================================================
app.get("/authorize", async (c) => {
  const url = new URL(c.req.url);
  const adminProvided = url.searchParams.get("admin");
  const adminCorrect = checkAdminSecret(adminProvided, c.env.ADMIN_SECRET);

  consoleLogger.info(
    `GET /authorize from ${c.req.header("cf-connecting-ip") ?? "?"} url=${redactAdminParam(c.req.url)}`,
  );

  if (!adminCorrect) {
    return adminRequiredPage(c.req.url);
  }

  let authRequest;
  try {
    authRequest = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    consoleLogger.warn(`parseAuthRequest failed: ${redactAdminParam(message)}`);
    return errorPage(400, "Invalid OAuth Request", "The OAuth authorization request could not be parsed. Re-initiate from your MCP client.");
  }

  const client = await c.env.OAUTH_PROVIDER.lookupClient(authRequest.clientId);
  if (!client) {
    return errorPage(400, "Unknown Client", `No registered OAuth client with id ${authRequest.clientId}.`);
  }

  return consentPage({
    client,
    scope: authRequest.scope ?? [],
    adminSecret: adminProvided!,
    requestUrl: c.req.url,
  });
});

// ============================================================
// POST /authorize — complete consent (admin-gated)
// ============================================================
app.post("/authorize", async (c) => {
  const form = await c.req.formData().catch(() => new FormData());
  const adminFromForm = (form.get("admin") as string | null) ?? null;
  const adminFromQuery = new URL(c.req.url).searchParams.get("admin");
  const adminProvided = adminFromForm ?? adminFromQuery;
  const adminCorrect = checkAdminSecret(adminProvided, c.env.ADMIN_SECRET);

  if (!adminCorrect) {
    consoleLogger.warn(`POST /authorize without valid admin secret — refused`);
    return adminRequiredPage(c.req.url);
  }

  let authRequest;
  try {
    authRequest = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    consoleLogger.warn(`POST parseAuthRequest failed: ${redactAdminParam(message)}`);
    return errorPage(400, "Invalid OAuth Request", "The OAuth authorization request could not be parsed. Re-initiate from your MCP client.");
  }

  // Single-tenant: all approved clients bind to the same HMRC tuple.
  const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
    request: authRequest,
    userId: "david",
    metadata: {
      issued_at: new Date().toISOString(),
      client_name: (await c.env.OAUTH_PROVIDER.lookupClient(authRequest.clientId))?.clientName,
    },
    scope: authRequest.scope ?? ["hmrc.read"],
    props: { tenant: "david" },
  });

  consoleLogger.info(
    `Consent approved for client=${authRequest.clientId} → redirecting to ${new URL(redirectTo).origin}/...`,
  );

  return Response.redirect(redirectTo, 302);
});

// ============================================================
// GET /oauth/hmrc/start — begin the inner HMRC OAuth (admin-gated)
// ============================================================
// The operator hits this once to connect the Worker to HMRC. It mints a signed
// CSRF state and redirects the browser to HMRC's authorize endpoint (Government
// Gateway sign-in) with the configured scopes. HMRC then redirects back to
// /oauth/hmrc/callback. Admin-gated so only the operator can (re-)connect the
// single tenant's HMRC account.
app.get("/oauth/hmrc/start", async (c) => {
  const adminProvided = new URL(c.req.url).searchParams.get("admin");
  if (!checkAdminSecret(adminProvided, c.env.ADMIN_SECRET)) {
    consoleLogger.warn("GET /oauth/hmrc/start without valid admin secret — refused");
    return errorPage(
      403,
      "Admin Secret Required",
      "Append ?admin=<ADMIN_SECRET> to start the HMRC connection. Only the operator can connect this single-tenant server.",
    );
  }
  const ctx = buildContext(c.env);
  const state = await createSignedState(c.env.STATE_SIGNING_SECRET);
  const authUrl = buildAuthorizeURL(ctx.oauthConfig, state);
  consoleLogger.info(
    `Inner HMRC OAuth start (${ctx.oauthConfig.environment}) → redirecting to Government Gateway.`,
  );
  return Response.redirect(authUrl, 302);
});

// ============================================================
// GET /oauth/hmrc/callback — HMRC redirects back here
// ============================================================
app.get("/oauth/hmrc/callback", (c) =>
  handleHmrcCallback(c as unknown as Parameters<typeof handleHmrcCallback>[0]),
);

// ============================================================
// Health check — public, no auth
// ============================================================
app.get("/", (c) =>
  c.text(
    "hmrc-mcp (OAuth 2.1 protected)\n" +
      "Endpoints:\n" +
      "  POST /mcp                                     — MCP Streamable HTTP (requires OAuth bearer)\n" +
      "  GET  /authorize?admin=...                     — Consent screen (admin-gated)\n" +
      "  POST /authorize?admin=...                     — Approve client (admin-gated)\n" +
      "  GET  /oauth/hmrc/start?admin=...              — Begin inner HMRC OAuth (admin-gated)\n" +
      "  GET  /oauth/hmrc/callback                     — HMRC OAuth callback\n" +
      "  GET  /.well-known/oauth-authorization-server  — RFC 8414 metadata (library)\n" +
      "  GET  /.well-known/oauth-protected-resource    — RFC 9728 metadata (library)\n" +
      "  POST /oauth/token                             — Token endpoint (library)\n" +
      "  POST /oauth/register                          — Dynamic Client Registration (library)\n",
    200,
  ),
);

// 404 for any other path
app.all("*", (c) => c.text("Not found", 404));

export default app;

export { successPage };
