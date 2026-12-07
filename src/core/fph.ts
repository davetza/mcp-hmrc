/**
 * HMRC Fraud Prevention Headers (FPH).
 *
 * HMRC legally requires every call to the Self Assessment / Income Tax (MTD)
 * APIs to carry a set of `Gov-Client-*` / `Gov-Vendor-*` headers describing the
 * device and software originating the request. Missing or malformed headers are
 * a hard production-approval blocker and can get an application's access revoked.
 *
 * Connection method: OTHER_DIRECT.
 * ------------------------------------------------------------------
 * We declare `Gov-Client-Connection-Method: OTHER_DIRECT` — "software making
 * calls directly to an API, not via a browser session". This is the honest
 * classification for a headless MCP server: there is no browser at API-call
 * time. Critically, OTHER_DIRECT's required header set is entirely
 * server/device-derived (Device-ID, MAC-Addresses, Local-IPs, Timezone,
 * User-Agent, User-IDs, vendor fields) with ZERO browser-derived headers
 * (no Gov-Client-Screens / Window-Size / Browser-JS-User-Agent / Public-Port),
 * which a Worker cannot supply. That choice is what makes FPH satisfiable here.
 *
 * Honesty note: a Cloudflare Worker cannot introspect the host's real MAC
 * address or LAN IPs. The OPERATOR supplies these values (for the machine that
 * effectively originates the calls) via configuration — they must be ACCURATE,
 * because HMRC validates them (see the Test FPH validator API). This module is a
 * pure builder: given the configured identity, it formats the headers exactly
 * as HMRC's spec requires. No I/O, fully unit-testable.
 *
 * Spec: https://developer.service.hmrc.gov.uk/guides/fraud-prevention/connection-method/other-direct/
 */

/**
 * Operator-supplied identity for the host that originates HMRC API calls.
 * All values must be real and accurate — HMRC validates them.
 */
export interface FphConfig {
  /** Stable UUID identifying the originating device. Generate once, keep constant. */
  deviceId: string;
  /** OS account username on the originating host, e.g. "david". */
  osUserId: string;
  /** Local/LAN IPv4/IPv6 addresses of the originating host. */
  localIps: string[];
  /** MAC addresses of the originating host's network interfaces. */
  macAddresses: string[];
  /**
   * IANA-style UTC offset of the originating host, e.g. "UTC+01:00".
   * HMRC requires the offset form, not a zone name.
   */
  timezone: string;
  /**
   * Gov-Client-User-Agent value: os-family/os-version/device-manufacturer/device-model.
   * e.g. "Linux/Cloudflare-Workers/Cloudflare/edge".
   */
  clientUserAgent: string;
  /** Vendor product name, e.g. "hmrc-mcp". */
  vendorProductName: string;
  /** Vendor software version, e.g. "0.1.0". */
  vendorVersion: string;
  /**
   * Optional vendor licence IDs (key=value pairs). Most personal-use builds have
   * none — omit the header entirely when empty (sending an empty value fails
   * validation).
   */
  vendorLicenseIds?: Record<string, string>;
}

/** Percent-encode a value per RFC 3986 for use in a `key=value&key=value` header. */
function enc(v: string): string {
  return encodeURIComponent(v);
}

/** Format a `key=value&key=value` list with each side percent-encoded. */
function kvList(pairs: Record<string, string>): string {
  return Object.entries(pairs)
    .map(([k, v]) => `${enc(k)}=${enc(v)}`)
    .join("&");
}

/**
 * ISO-8601 timestamp with millisecond precision and explicit `Z`, the form HMRC
 * expects for Gov-Client-Local-IPs-Timestamp.
 */
export function fphTimestamp(now: Date = new Date()): string {
  return now.toISOString();
}

/**
 * Build the full OTHER_DIRECT fraud-prevention header set.
 *
 * Returns a plain header record ready to spread into a fetch() `headers` object.
 * The `Gov-Client-Local-IPs-Timestamp` is generated at call time (now), since it
 * must reflect when the IP list was observed.
 *
 * Throws if a required field is empty — better to fail loudly here than to send
 * HMRC a header that fails validation and risks the application's standing.
 */
export function buildFraudPreventionHeaders(
  config: FphConfig,
  now: Date = new Date(),
): Record<string, string> {
  requireNonEmpty("deviceId", config.deviceId);
  requireNonEmpty("osUserId", config.osUserId);
  requireNonEmpty("timezone", config.timezone);
  requireNonEmpty("clientUserAgent", config.clientUserAgent);
  requireNonEmpty("vendorProductName", config.vendorProductName);
  requireNonEmpty("vendorVersion", config.vendorVersion);
  if (config.localIps.length === 0) {
    throw new Error("FPH: at least one local IP is required for OTHER_DIRECT.");
  }
  if (config.macAddresses.length === 0) {
    throw new Error("FPH: at least one MAC address is required for OTHER_DIRECT.");
  }

  const headers: Record<string, string> = {
    "Gov-Client-Connection-Method": "OTHER_DIRECT",
    "Gov-Client-Device-ID": config.deviceId,
    "Gov-Client-User-IDs": kvList({ os: config.osUserId }),
    "Gov-Client-Timezone": config.timezone,
    "Gov-Client-Local-IPs": config.localIps.map(enc).join(","),
    "Gov-Client-Local-IPs-Timestamp": fphTimestamp(now),
    "Gov-Client-MAC-Addresses": config.macAddresses.map(enc).join(","),
    "Gov-Client-User-Agent": config.clientUserAgent,
    "Gov-Vendor-Product-Name": enc(config.vendorProductName),
    "Gov-Vendor-Version": kvList({ [config.vendorProductName]: config.vendorVersion }),
  };

  if (config.vendorLicenseIds && Object.keys(config.vendorLicenseIds).length > 0) {
    headers["Gov-Vendor-License-IDs"] = kvList(config.vendorLicenseIds);
  }

  return headers;
}

function requireNonEmpty(field: string, value: string): void {
  if (!value || value.trim().length === 0) {
    throw new Error(`FPH: required field '${field}' is empty.`);
  }
}
