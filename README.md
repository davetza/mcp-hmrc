# mcp-hmrc

> I built this for myself and I run it every day. The code is here as a reference. Hostnames, IDs and email addresses are placeholders, so set your own before you deploy.

Read-only MCP server for **UK HMRC personal tax data** — Self Assessment balance,
income, National Insurance, tax calculations — via the [HMRC Developer Hub
APIs](https://developer.service.hmrc.gov.uk/), authenticated through **Government
Gateway** (OAuth 2.0).

**v0.1.0 — sandbox-first.** Built to run against HMRC's **sandbox** (`test-api.service.hmrc.gov.uk`)
with synthetic test users first. Going live against real taxpayer data is a
zero-code flip of `HMRC_ENV` once HMRC **production credentials** are approved
(a separate, manual, slow approval process — not part of this build).

> "Government Gateway" is only the identity layer. You sign in *with* your
> Government Gateway credentials at HMRC's authorize endpoint; this server then
> calls the individual HMRC product APIs with the resulting OAuth token. There is
> no "Government Gateway data API".

| | Local stdio | Cloudflare Worker |
|---|---|---|
| **Use case** | Claude Code on this Mac | Cowork, claude.ai connectors, anywhere remote |
| **Transport** | MCP stdio | MCP Streamable HTTP (`POST /mcp`, JSON response mode) |
| **MCP auth** | implicit (stdio) | **OAuth 2.1** (DCR + PKCE-S256 + rotating refresh) |
| **HMRC token storage** | macOS Keychain | Cloudflare KV (`HMRC_KV`) |
| **Identity gate** | OS-level | Pre-shared `ADMIN_SECRET` on `/authorize` + `/oauth/hmrc/start` |

## Read-only by construction

There are **no write tools** anywhere — no filing returns, no moving money, no
POST escape hatch. The toolset simply does not contain any mutating operation.
This is informational only and **not** professional tax advice.

## Status: code complete, not yet connected to HMRC

The server builds and its logic is unit-tested (`npm test`, 90 tests green), but
it has **not** been run against the live HMRC sandbox yet. Two things remain
before it returns data:

1. **External setup** (needs your HMRC + Cloudflare accounts) — see the runbook
   below: register an HMRC sandbox application, create a sandbox test user, create
   KV namespaces, set secrets (including the fraud-prevention identity), deploy.
2. **Endpoint verification.** The exact API paths/versions in
   [`src/core/config.ts`](src/core/config.ts) `HMRC_APIS` are marked
   `confidence: "spike"` — they are best-known shapes that **must be confirmed
   against the live sandbox catalogue** before being relied upon. The
   `hmrc_api_get` escape hatch lets you call a corrected path immediately without
   a code change. `hmrc_get_tax_code` and `hmrc_get_state_pension_forecast` are
   the least certain (the latter likely lives in a DWP service, not the HMRC
   individual-API set).

## Fraud-prevention headers (the part that makes this work headless)

HMRC legally requires `Gov-Client-*` / `Gov-Vendor-*` fraud-prevention headers on
the Self Assessment / Income Tax (MTD) APIs. This server declares
**`Gov-Client-Connection-Method: OTHER_DIRECT`** ([src/core/fph.ts](src/core/fph.ts)),
whose required header set is entirely server/device-derived (Device-ID,
MAC-Addresses, Local-IPs, Timezone, User-Agent, vendor fields) with **no**
browser-derived headers — which is what makes them satisfiable from a headless
Worker.

**These values must be accurate** — HMRC validates them, and there is a [Test FPH
validator API](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/txm-fph-validator-api/1.0)
you should check `fph.ts`'s output against before relying on production. The
operator supplies them (`FPH_*` config) for the host that effectively originates
the calls.

## Architecture

```
Client (Cowork) ─▶  GET/POST /authorize    (consent UI + completion, both admin-gated)
                    /oauth/token           (token issuance + rotation, library)
                    /oauth/register        (RFC 7591 DCR, library)
                    /mcp                    (apiHandler — only entered with valid token)
                    GET /                   (public plain-text health check)
                                              │
Operator (browser) ▶ /oauth/hmrc/start     (admin-gated; redirects to Government Gateway)
HMRC redirect ─────▶ /oauth/hmrc/callback  (verify signed state → exchange → store in HMRC_KV)
                                              │
                                              ▼
                        HmrcContext → apiGet(path, version)
                          → OAuth bearer + OTHER_DIRECT fraud headers
                          → test-api.service.hmrc.gov.uk (or prod)
```

Built on [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider)
v0.7.0 (pinned exact). The library owns the OAuth machinery; the app owns the
admin-gated consent screen + the inner HMRC OAuth dance.

**Two distinct OAuth layers** (don't conflate their token lifetimes):
- **Outer** (MCP client ↔ Worker, library-issued): 1-hour access token, ~1-year
  rotating refresh token. The client library refreshes these transparently.
- **Inner** (Worker ↔ HMRC, via Government Gateway): ~4-hour access token,
  single-use rotating refresh token with a fixed ~18-month absolute expiry
  (no rolling inactivity window). Stored in `HMRC_KV`.

## Project layout

```
hmrc-mcp/
├── src/core/                  # Transport-agnostic; used by BOTH deployments
│   ├── client.ts              #   apiGet + refresh mutex + 401 retry + FPH injection + SSRF guard
│   ├── config.ts              #   HmrcConfig, env URLs, scopes, HMRC_APIS spec table
│   ├── context.ts             #   HmrcContext bundle
│   ├── dates.ts               #   UK tax-year parsing/formatting (6 Apr–5 Apr)
│   ├── fph.ts                 #   Fraud-prevention header builder (OTHER_DIRECT)
│   ├── hmrcAuth.ts            #   OAuth code exchange + refresh + authorize URL
│   ├── response.ts            #   Response contract (sandbox banner, tax-year anchor, status)
│   ├── schemas.ts             #   Zod schemas (TaxYearQuery, BalanceQuery, ApiGet)
│   ├── tokenStore.ts          #   TokenStore interface
│   ├── toolRegistry.ts        #   buildToolRegistry + error classification
│   └── tools/                 #   lifecycle (status), data (the 7 read tools), generic (escape)
├── src/local/                 # Local stdio deployment (Keychain + browser OAuth CLI)
└── worker/                    # Cloudflare Worker — OAuth-protected MCP
    ├── wrangler.toml
    └── src/{index,buildContext,env,html}.ts, oauth/*, upstream/*, mcp/handler.ts
```

## Tool surface (all read-only)

| Tool | Data | HMRC API (confidence) |
|---|---|---|
| `hmrc_status` | Environment, auth state, token expiry, scopes, disclaimer | — |
| `hmrc_authorize` | Returns the operator's connect instructions / runs the flow | — |
| `hmrc_get_self_assessment_balance` | Overdue / payable / pending + payments on account | View SA Account (spike) |
| `hmrc_get_employment_income` | Employer-reported income + tax paid for a tax year | Individual Employment (spike) |
| `hmrc_get_individual_income` | SA income summary for a tax year | Individual Income (spike) |
| `hmrc_get_national_insurance` | NI figures for a tax year | National Insurance (spike) |
| `hmrc_get_tax_calculation` | SA calculation (estimate until filed) | Individual Calculations MTD (spike) |
| `hmrc_get_tax_code` | Current tax code | **unconfirmed** endpoint |
| `hmrc_get_state_pension_forecast` | Forecast / qualifying years | **unconfirmed** (likely DWP) |
| `hmrc_api_get` | Escape hatch: any GET path + Accept version | read-only |

Every data response is wrapped by the response contract: a sandbox/production
banner (sandbox figures are unmistakably labelled as test data), the full tax-year
range (`6 April 2025 to 5 April 2026`), a figure status, a retrieval timestamp,
and caveats (e.g. the 3–5 day payment-allocation lag). Money values pass through
untouched — missing values are `null`, never coerced to `0`.

## Deployment runbook (Worker, sandbox)

### 1. Register an HMRC sandbox application

At <https://developer.service.hmrc.gov.uk/> create an application, subscribe it to
the relevant APIs (Self Assessment, Individual Income/Employment, National
Insurance, Individual Calculations), and set the redirect URI to:

```
https://hmrc-mcp.example.com/oauth/hmrc/callback
```

Note the sandbox **client id** and **client secret**. Create a **sandbox test
user** (individual) and note its generated **NINO** and **UTR**.

### 2. Cloudflare KV + secrets

```bash
cd worker
export CLOUDFLARE_API_TOKEN=$(jq -r '.api_token' ~/.cloudflare/config.json)
export CLOUDFLARE_ACCOUNT_ID=$(jq -r '.account_id' ~/.cloudflare/config.json)

# Create FRESH namespaces for THIS worker (do not reuse another worker's) and
# paste the returned ids into wrangler.toml (they are placeholders right now):
npx wrangler kv namespace create OAUTH_KV
npx wrangler kv namespace create HMRC_KV

# Secrets:
npx wrangler secret put HMRC_CLIENT_ID
npx wrangler secret put HMRC_CLIENT_SECRET
npx wrangler secret put ADMIN_SECRET          # openssl rand -hex 32
npx wrangler secret put STATE_SIGNING_SECRET  # openssl rand -hex 32
npx wrangler secret put HMRC_NINO             # sandbox test user's NINO
npx wrangler secret put HMRC_UTR              # sandbox test user's UTR
# Fraud-prevention identity (must be accurate — HMRC validates):
npx wrangler secret put FPH_DEVICE_ID         # stable UUID (generate once)
npx wrangler secret put FPH_OS_USER_ID        # OS account username
npx wrangler secret put FPH_MAC_ADDRESSES     # comma-separated MAC(s)
# FPH_LOCAL_IPS / FPH_TIMEZONE / FPH_CLIENT_USER_AGENT are [vars] in wrangler.toml.
```

Non-secret `[vars]` already live in `wrangler.toml`: `WORKER_PUBLIC_HOST` (must
match the Worker's public domain — it builds the OAuth callback + start URLs),
`HMRC_ENV` (defaults to `sandbox`), and the non-sensitive FPH fields. A daily
cron (`0 4 * * *`, 04:00 UTC) runs the token-warmth + library-purge job. Then
`npx wrangler deploy`.

### 3. Connect the worker to HMRC (one-time)

Visit, in a browser:

```
https://hmrc-mcp.example.com/oauth/hmrc/start?admin=<ADMIN_SECRET>
```

Sign in with the sandbox test user's Government Gateway credentials and grant
access. HMRC redirects to `/oauth/hmrc/callback`, the worker exchanges the code
and stores the token tuple in `HMRC_KV`. Tokens last up to 18 months.

### 4. Wire into an MCP client

In Cowork / claude.ai connectors, add `https://hmrc-mcp.example.com/mcp` (leave
client id/secret blank — the connector does Dynamic Client Registration). On
first connect your browser lands on the admin-gate page; append
`&admin=<ADMIN_SECRET>` and approve.

## Local stdio deployment

```bash
npm install && npm run build
export HMRC_CLIENT_ID=... HMRC_CLIENT_SECRET=... HMRC_ENV=sandbox
export HMRC_NINO=... HMRC_UTR=...
export FPH_DEVICE_ID=... FPH_OS_USER_ID=$USER FPH_LOCAL_IPS=192.168.x.y \
       FPH_MAC_ADDRESSES=AA:BB:CC:DD:EE:FF FPH_TIMEZONE=UTC+01:00
node dist/local/index.js authorize        # opens browser, stores tokens in Keychain
```

The HMRC application must have `http://localhost:9876/callback` registered as a
redirect URI for the local flow. Wire into Claude Code with `claude mcp add`.

## Verification

```bash
npm test                              # vitest — 90 tests
npx tsc --noEmit                      # core + local typecheck
npx tsc -p worker/tsconfig.json --noEmit
```

Tests are pure-function (Node env): `dates` (tax-year boundary + century
rollover), `fph` (OTHER_DIRECT header set, no browser headers, validation),
`response` (sandbox labelling, tax-year anchoring, null-not-zero), `schemas`,
`urlResolution` (SSRF/host-switch guard), `adminGate`, `escape`, `warmth`.

**Before relying on real data**: assert `fph.ts` output against HMRC's Test FPH
validator API (zero errors), then confirm each `HMRC_APIS` path/version against a
live sandbox test user, promoting each from `spike` to `confirmed`.

## Security posture

- **OAuth 2.1 + PKCE-S256 required**; refresh tokens auto-rotate.
- **Admin gate** (`?admin=<ADMIN_SECRET>`, constant-time) on `GET /authorize`,
  `POST /authorize`, and `GET /oauth/hmrc/start` — only the operator can attach a
  client or connect HMRC.
- **HMAC-signed CSRF state** (10-min TTL) on the inner HMRC OAuth dance.
- **SSRF guard** — tool paths are re-parsed and verified to stay on the
  configured HMRC origin; the Zod schema rejects `..` segments.
- **Single-tenant**, read-only by construction.
- **Token sensitivity** — the `HMRC_KV` refresh token is standing access to
  authoritative tax PII (up to 18 months). Never logged. Panic runbook below.

## Key risks tracked

- **Single-use refresh rotation.** HMRC rotates the refresh token on every
  refresh; a lost rotation forces a full Government Gateway re-auth. Mitigated by
  the in-isolate mutex + atomic pair write in `core/client.ts`. Promote
  `KVTokenStore` → Durable Object on the first observed `invalid_grant`.
- **18-month absolute refresh expiry.** HMRC's inner refresh token has a fixed
  ~18-month lifetime regardless of use (there is no rolling inactivity window);
  after that, a full Government Gateway re-auth via `/oauth/hmrc/start` is
  required. The daily 04:00 UTC warmth cron keeps the single-use chain exercised
  and current, but cannot extend the 18-month ceiling and cannot bootstrap from
  an empty `HMRC_KV` (a wipe needs a manual re-connect).
- **Production approval is a hard external blocker**, not engineering — manual
  HMRC process built for commercial vendors; may be slow or denied for personal
  use. Sandbox is independently valuable.

### Panic / recovery

```bash
# Re-connect HMRC (after HMRC_KV wipe or HMRC-side revocation):
#   visit https://hmrc-mcp.example.com/oauth/hmrc/start?admin=<ADMIN_SECRET>

# Revoke all issued MCP clients (wipe OAUTH_KV — HMRC connection survives):
export CLOUDFLARE_API_TOKEN=$(jq -r '.api_token' ~/.cloudflare/config.json)
NS=$(npx wrangler kv namespace list | jq -r '.[] | select(.title|endswith("OAUTH_KV")).id')
npx wrangler kv key list --namespace-id="$NS" | jq -r '.[].name' | \
  xargs -I {} npx wrangler kv key delete --namespace-id="$NS" "{}"

# Disconnect HMRC (force re-auth):
NS=$(npx wrangler kv namespace list | jq -r '.[] | select(.title|endswith("HMRC_KV")).id')
npx wrangler kv key delete --namespace-id="$NS" 'hmrc:tokens'
```

## References

- [HMRC API catalogue](https://developer.service.hmrc.gov.uk/api-documentation/docs/api)
- [User-restricted endpoints / OAuth](https://developer.service.hmrc.gov.uk/api-documentation/docs/authorisation/user-restricted-endpoints)
- [Fraud prevention — OTHER_DIRECT](https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/other-direct/)
- [Test Fraud Prevention Headers API](https://developer.service.hmrc.gov.uk/api-documentation/docs/api/service/txm-fph-validator-api/1.0)
- [`@cloudflare/workers-oauth-provider`](https://github.com/cloudflare/workers-oauth-provider)
