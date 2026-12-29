// Who may call the MCP endpoint (DECISIONS.md, 2026-12-12; the same checks as workout-app
// record 0027 and papertrade, app-platform records 0192 and 0193):
// 1. a bearer token signed by the platform's Pocket ID (its JWKS), with iss = OIDC_ISSUER,
//    aud = this app's MCP resource (so the page's own token, or another app's, is refused), unexpired;
// 2. Pocket ID's userinfo for that token (cached five minutes) names the same subject and one of
//    MCP_ALLOWED_GROUPS. Access tokens carry no groups, hence the second call.
// Anything else is a 401 that names the RFC 9728 metadata, so Claude knows where to sign in.
//
// PageAccess is the other door, for /files (files.mjs): the page's own token, checked as PostgREST checks it for
// /api (signature, iss, expiry, aud = this app's client). Neither token opens the other's door.
import { createHash } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";

const CACHE_MS = 5 * 60 * 1000;

export class AccessCheck {
  constructor(settings, { fetchImpl = fetch, log = console } = {}) {
    this.settings = settings;
    this.fetch = fetchImpl;
    this.log = log;
    this.cache = new Map();
    this.discovery = null;
    this.jwks = null;
  }

  async config() {
    if (!this.discovery) {
      const url = this.settings.issuer.replace(/\/+$/, "") + "/.well-known/openid-configuration";
      const r = await this.fetch(url);
      if (!r.ok) throw new Error(`discovery: ${r.status}`);
      const d = await r.json();
      if (!d.jwks_uri || !d.userinfo_endpoint) throw new Error("discovery: no jwks_uri or userinfo_endpoint");
      this.discovery = d;
      this.jwks = createRemoteJWKSet(new URL(d.jwks_uri));
    }
    return this.discovery;
  }

  // The token's claims, if the platform's Pocket ID signed it for this audience
  async claims(authorization, audience) {
    const m = /^Bearer\s+([A-Za-z0-9_\-.]+)$/.exec(authorization || "");
    if (!m) throw new AuthError("no bearer token");
    const token = m[1];
    const cfg = await this.config();
    let payload;
    try {
      ({ payload } = await jwtVerify(token, this.jwks, { issuer: this.settings.issuer, audience, algorithms: ["RS256", "ES256", "EdDSA", "PS256"] }));
    } catch (e) {
      throw new AuthError(`token refused: ${e.code || e.message}`);
    }
    if (!payload.sub) throw new AuthError("token has no subject");
    return { token, cfg, payload };
  }

  // → { iss, sub, groups } or throws (the caller answers 401)
  async verify(authorization) {
    const { token, cfg, payload } = await this.claims(authorization, this.settings.audiences);
    const info = await this.userinfo(token, cfg.userinfo_endpoint);
    if (info.sub !== payload.sub) throw new AuthError("userinfo subject differs");
    if (!info.groups.some((g) => this.settings.allowedGroups.includes(g))) {
      this.log.info?.(`MCP token for ${payload.sub} refused: not in ${this.settings.allowedGroups.join(",")}`);
      throw new AuthError("not in an allowed group");
    }
    return { iss: payload.iss, sub: payload.sub, groups: info.groups };
  }

  async userinfo(token, endpoint) {
    const key = createHash("sha256").update(token).digest("hex");
    const hit = this.cache.get(key);
    if (hit && hit.until > Date.now()) return hit.info;
    let info;
    try {
      const r = await this.fetch(endpoint, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(`userinfo: ${r.status}`);
      const j = await r.json();
      info = { sub: j.sub, groups: Array.isArray(j.groups) ? j.groups.filter((g) => typeof g === "string") : [] };
    } catch (e) {
      this.log.warn?.(`MCP token refused: ${e.message}`);
      throw new AuthError("userinfo failed");
    }
    if (this.cache.size > 1000) this.cache.clear();
    this.cache.set(key, { until: Date.now() + CACHE_MS, info });
    return info;
  }
}

export class PageAccess extends AccessCheck {
  // → { iss, sub } or throws
  async verify(authorization) {
    const { payload } = await this.claims(authorization, this.settings.pageAudience);
    return { iss: payload.iss, sub: payload.sub };
  }
}

export class AuthError extends Error {}
