import { describe, it, expect } from "vitest";
import { z } from "zod";
import { invokeToolAsMcpResult, type ToolDef } from "../src/core/toolRegistry.js";
import {
  HmrcAuthError,
  HmrcNotAuthorizedError,
  HmrcNotFoundError,
  HmrcRateLimitError,
  HmrcUpstreamError,
} from "../src/core/client.js";

const logger = { error: () => {} };

function mk(name: string, handler: () => Promise<unknown>): ToolDef {
  return { name, description: "", schema: z.any(), invoke: handler };
}

const tools: ToolDef[] = [
  mk("ok", async () => ({ ok: 1 })),
  mk("notauth", async () => {
    throw new HmrcNotAuthorizedError();
  }),
  mk("autherr", async () => {
    throw new HmrcAuthError("re-auth needed");
  }),
  mk("notfound", async () => {
    throw new HmrcNotFoundError("body", "404 no record");
  }),
  mk("rate", async () => {
    throw new HmrcRateLimitError(120, "rate limited");
  }),
  mk("ratenull", async () => {
    throw new HmrcRateLimitError(null, "rate limited");
  }),
  mk("upstream", async () => {
    throw new HmrcUpstreamError(502, "b", "upstream down");
  }),
  mk("zod", async () => {
    z.object({ a: z.string() }).parse({ a: 1 });
  }),
  mk("generic", async () => {
    throw new Error("generic boom");
  }),
  mk("raw", async () => {
    throw "raw string error";
  }),
];

function body(result: { content: { text: string }[] }): Record<string, unknown> {
  return JSON.parse(result.content[0].text);
}

describe("invokeToolAsMcpResult / classifyError", () => {
  it("unknown tool → isError with 'Unknown tool'", async () => {
    const r = await invokeToolAsMcpResult(tools, "nope", {}, logger);
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("Unknown tool");
  });

  it("success → no isError, payload is the serialized result", async () => {
    const r = await invokeToolAsMcpResult(tools, "ok", {}, logger);
    expect(r.isError).toBeUndefined();
    expect(body(r)).toEqual({ ok: 1 });
  });

  it("HmrcNotAuthorizedError → hint points at hmrc_authorize", async () => {
    const r = await invokeToolAsMcpResult(tools, "notauth", {}, logger);
    expect(r.isError).toBe(true);
    expect(String(body(r).hint)).toContain("hmrc_authorize");
  });

  it("HmrcAuthError → hint points at hmrc_authorize", async () => {
    const r = await invokeToolAsMcpResult(tools, "autherr", {}, logger);
    expect(String(body(r).hint)).toContain("hmrc_authorize");
  });

  it("HmrcNotFoundError → hint mentions enrolment", async () => {
    const r = await invokeToolAsMcpResult(tools, "notfound", {}, logger);
    expect(String(body(r).hint)).toMatch(/enrolled|Making Tax Digital/);
  });

  it("HmrcRateLimitError with seconds → hint cites the seconds", async () => {
    const r = await invokeToolAsMcpResult(tools, "rate", {}, logger);
    expect(String(body(r).hint)).toContain("120 seconds");
  });

  it("HmrcRateLimitError with null → hint says 60 seconds", async () => {
    const r = await invokeToolAsMcpResult(tools, "ratenull", {}, logger);
    expect(String(body(r).hint)).toContain("60 seconds");
  });

  it("HmrcUpstreamError → isError with no hint field", async () => {
    const r = await invokeToolAsMcpResult(tools, "upstream", {}, logger);
    expect(r.isError).toBe(true);
    expect(body(r).hint).toBeUndefined();
  });

  it("ZodError → 'Invalid tool input' naming the field", async () => {
    const r = await invokeToolAsMcpResult(tools, "zod", {}, logger);
    expect(r.content[0].text).toContain("Invalid tool input");
    expect(r.content[0].text).toContain("a");
  });

  it("generic Error → message surfaced", async () => {
    const r = await invokeToolAsMcpResult(tools, "generic", {}, logger);
    expect(body(r).error).toContain("generic boom");
  });

  it("non-Error throw → String(err) surfaced", async () => {
    const r = await invokeToolAsMcpResult(tools, "raw", {}, logger);
    expect(body(r).error).toContain("raw string error");
  });
});
