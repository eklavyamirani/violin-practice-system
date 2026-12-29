// Configuration (DECISIONS.md, 2026-12-12). The MCP endpoint is served only when all of these
// are set, so a deployment without them serves no MCP at all (fail closed):
//   APP_URL             the app's public URL; the MCP resource is APP_URL + /mcp, the audience
//                       Pocket ID puts in Claude's tokens (app-platform record 0193)
//   OIDC_ISSUER         the platform's Pocket ID (runtime contract, component oidc: true)
//   MCP_ALLOWED_GROUPS  Pocket ID groups whose members may connect (any Pocket ID account can
//                       get a token for the resource, so this is what limits access)
//   DATABASE_URL        the runtime role (database: runtime), the same role PostgREST runs as
// Optional: MCP_EXTRA_AUDIENCES (comma list), PORT (default 8080), TZ (the player's time zone).
// Recordings (files.mjs) are served only with both of:
//   FILES_DIR           the volume they are kept on
//   OIDC_AUDIENCE       the page's own Pocket ID client, whose tokens may use them (component oidc: true)
export const MCP_PATH = "/mcp";
export const FILES_PATH = "/files";
export const METADATA_PATH = "/.well-known/oauth-protected-resource" + MCP_PATH;

const list = (v) => String(v || "").split(",").map((x) => x.trim()).filter(Boolean);

export function settingsFromEnv(env = process.env) {
  const appUrl = (env.APP_URL || "").replace(/\/+$/, "");
  const issuer = env.OIDC_ISSUER || ""; // as the IdP writes it in "iss"
  const groups = list(env.MCP_ALLOWED_GROUPS);
  const missing = [["APP_URL", appUrl], ["OIDC_ISSUER", issuer], ["MCP_ALLOWED_GROUPS", groups.length], ["DATABASE_URL", env.DATABASE_URL]]
    .filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) return { missing };
  const resource = appUrl + MCP_PATH;
  return {
    resource,
    issuer,
    allowedGroups: groups,
    audiences: [resource, ...list(env.MCP_EXTRA_AUDIENCES)],
    metadataUrl: appUrl + METADATA_PATH,
    databaseUrl: env.DATABASE_URL,
    port: Number(env.PORT) || 8080,
    pageAudience: env.OIDC_AUDIENCE || "",
    filesDir: env.OIDC_AUDIENCE ? env.FILES_DIR || "" : "",
  };
}
