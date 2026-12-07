#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import type { HmrcConfig, HmrcEnvironment } from "../core/config.js";
import { DEFAULT_SCOPES } from "../core/config.js";
import type { HmrcContext } from "../core/context.js";
import type { FphConfig } from "../core/fph.js";
import { buildToolRegistry, describeTools, invokeToolAsMcpResult } from "../core/toolRegistry.js";
import { hmrcStatus } from "../core/tools/lifecycle.js";

import { KeychainTokenStore } from "./keychainStore.js";
import { stderrLogger } from "./log.js";
import { runAuthorizeFlow } from "./oauthCli.js";

// ============================================================
// Configuration
// ============================================================

const LOCAL_REDIRECT_URI = "http://localhost:9876/callback";
const VERSION = "0.1.0";

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

function buildFph(): FphConfig {
  return {
    deviceId: process.env.FPH_DEVICE_ID ?? "",
    osUserId: process.env.FPH_OS_USER_ID ?? process.env.USER ?? "",
    localIps: splitList(process.env.FPH_LOCAL_IPS),
    macAddresses: splitList(process.env.FPH_MAC_ADDRESSES),
    timezone: process.env.FPH_TIMEZONE ?? "UTC+00:00",
    clientUserAgent:
      process.env.FPH_CLIENT_USER_AGENT ?? `${process.platform}/node-${process.versions.node}/local/cli`,
    vendorProductName: process.env.FPH_VENDOR_PRODUCT_NAME ?? "hmrc-mcp",
    vendorVersion: process.env.FPH_VENDOR_VERSION ?? VERSION,
  };
}

/**
 * Read OAuth client credentials + HMRC config from the environment.
 *
 * Set these in your shell rc (`export HMRC_CLIENT_ID=...`). The HMRC application
 * must have `http://localhost:9876/callback` registered as a redirect URI.
 * Fraud-prevention headers (FPH_*) must reflect this real machine — HMRC
 * validates them.
 */
function loadConfig(): HmrcConfig {
  const clientId = process.env.HMRC_CLIENT_ID;
  const clientSecret = process.env.HMRC_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    process.stderr.write(
      "ERROR: HMRC_CLIENT_ID and HMRC_CLIENT_SECRET environment variables must be set.\n" +
        "Register an HMRC application at https://developer.service.hmrc.gov.uk/ with redirect URI\n" +
        `  ${LOCAL_REDIRECT_URI}\n` +
        "then export the credentials before running.\n",
    );
    process.exit(2);
  }
  const environment: HmrcEnvironment =
    process.env.HMRC_ENV === "production" ? "production" : "sandbox";
  return {
    clientId,
    clientSecret,
    redirectUri: LOCAL_REDIRECT_URI,
    environment,
    scopes: [...DEFAULT_SCOPES],
    nino: process.env.HMRC_NINO,
    utr: process.env.HMRC_UTR,
    fph: buildFph(),
  };
}

function buildContext(): HmrcContext {
  return {
    tokenStore: new KeychainTokenStore(),
    oauthConfig: loadConfig(),
    logger: stderrLogger,
  };
}

// ============================================================
// CLI subcommand: `node dist/local/index.js authorize | status | help`
// ============================================================

async function maybeRunCli(): Promise<boolean> {
  const sub = process.argv[2];
  if (!sub) return false;

  const ctx = buildContext();

  if (sub === "authorize") {
    try {
      const tokens = await runAuthorizeFlow(ctx);
      process.stderr.write(
        `\n✓ Authorization complete. Access token expires ${tokens.expiresAt.toISOString()}.\n`,
      );
      process.exit(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stderr.write(`\n✗ Authorization failed: ${msg}\n`);
      process.exit(1);
    }
  }

  if (sub === "status") {
    const status = await hmrcStatus(ctx);
    process.stdout.write(JSON.stringify(status, null, 2) + "\n");
    process.exit(0);
  }

  if (sub === "--help" || sub === "-h" || sub === "help") {
    process.stdout.write(
      `hmrc-mcp (local stdio)\n\n` +
        `Usage:\n` +
        `  hmrc-mcp authorize    Run OAuth bootstrap and store tokens in macOS Keychain\n` +
        `  hmrc-mcp status       Print token status as JSON\n` +
        `  hmrc-mcp              Start MCP stdio server (used by Claude Code)\n\n` +
        `Required environment:\n` +
        `  HMRC_CLIENT_ID, HMRC_CLIENT_SECRET\n`,
    );
    process.exit(0);
  }

  process.stderr.write(`Unknown subcommand: ${sub}\n`);
  process.exit(2);
}

// ============================================================
// MCP server
// ============================================================

async function startMcpServer(): Promise<void> {
  const ctx = buildContext();

  const tools = buildToolRegistry(ctx, async () => {
    const tokens = await runAuthorizeFlow(ctx);
    return {
      success: true,
      message: `Hmrc authorization completed. Tokens stored in ${ctx.tokenStore.describe()}.`,
      expires_at: tokens.expiresAt.toISOString(),
    };
  });

  const server = new Server(
    { name: "hmrc-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: describeTools(tools),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: rawArgs } = request.params;
    return invokeToolAsMcpResult(tools, name, rawArgs, ctx.logger);
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  ctx.logger.info("hmrc-mcp (local stdio) connected");
}

// ============================================================
// Entry
// ============================================================

(async () => {
  const handled = await maybeRunCli();
  if (handled) return;
  await startMcpServer();
})().catch((err) => {
  process.stderr.write(`Fatal: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
