import type { Logger } from "../../src/core/log.js";

/** Workers logger writes to console; picked up by `wrangler tail`. */
export const consoleLogger: Logger = {
  info: (m) => console.log(`[hmrc-mcp info] ${m}`),
  warn: (m) => console.warn(`[hmrc-mcp warn] ${m}`),
  error: (m) => console.error(`[hmrc-mcp error] ${m}`),
};
