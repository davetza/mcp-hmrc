import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import type { Env } from "../env.js";
import { buildContext, hmrcCallbackURL } from "../buildContext.js";
import {
  buildToolRegistry,
  describeTools,
  invokeToolAsMcpResult,
} from "../../../src/core/toolRegistry.js";
import { hmrcStatus } from "../../../src/core/tools/lifecycle.js";

/**
 * POST /mcp — the OAuth-protected MCP endpoint.
 *
 * The library validates the issued bearer BEFORE we are called. If we are
 * invoked, the token is valid; `ctx.props` carries whatever was passed to
 * completeAuthorization() (currently `{ tenant: "david" }`).
 *
 * We rebuild the HmrcContext per request (cheap — KV binding lookup +
 * env destructuring) so the in-isolate auth mutex still serializes refresh
 * correctly across concurrent requests within an isolate.
 *
 * Stateless mode (sessionIdGenerator: undefined) + JSON response mode
 * (enableJsonResponse: true) means one POST = one JSON response. No SSE,
 * no per-session state. Each request is independent.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // `ctx.props` is injected by workers-oauth-provider when the route is
    // entered via a valid bearer. Not used here directly (single-tenant)
    // but available for future per-client behavior.
    // const props = (ctx as ExecutionContext & { props?: unknown }).props;

    const hmrc = buildContext(env);

    const tools = buildToolRegistry(hmrc, async () => {
      // On the worker, `hmrc_authorize` returns the URL the operator visits in
      // a browser to connect the Worker to HMRC. It is admin-gated, so the model
      // cannot complete it on its own.
      const status = await hmrcStatus(hmrc);
      const startUrl = `https://${env.WORKER_PUBLIC_HOST}/oauth/hmrc/start?admin=<ADMIN_SECRET>`;
      return {
        message:
          "To connect this server to HMRC, the operator visits the start URL below in a browser " +
          "(replace <ADMIN_SECRET> with the real admin secret), signs in with Government Gateway, and grants access. " +
          "This is a one-time step (tokens last up to 18 months). Single-tenant: only the operator can do this.",
        start_url: startUrl,
        hmrc_callback_url: hmrcCallbackURL(env),
        current_status: status,
      };
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    const server = new Server(
      { name: "hmrc-mcp", version: "0.1.0" },
      { capabilities: { tools: {} } },
    );

    server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: describeTools(tools),
    }));

    server.setRequestHandler(CallToolRequestSchema, async (req) => {
      const { name, arguments: rawArgs } = req.params;
      return invokeToolAsMcpResult(tools, name, rawArgs, hmrc.logger);
    });

    await server.connect(transport);
    return transport.handleRequest(request);
  },
};
