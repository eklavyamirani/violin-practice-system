// A stand-in Pocket ID (discovery, JWKS, userinfo) for the tests: signs tokens as the real one does.
import http from "node:http";
import { generateKeyPair, exportJWK, SignJWT } from "jose";

export const listen = (handler) => new Promise((ok) => { const s = http.createServer(handler).listen(0, "127.0.0.1", () => ok(s)); });
export const base = (s) => `http://127.0.0.1:${s.address().port}`;

// users: { <sub>: [groups] } → { issuer, token({ sub, aud, iss, exp }), close() }
export async function startIdp(users = {}) {
  const keys = await generateKeyPair("RS256"), jwk = { ...(await exportJWK(keys.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  let issuer;
  const server = await listen((req, res) => {
    const json = (v) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(v)); };
    if (req.url === "/.well-known/openid-configuration") return json({ issuer, jwks_uri: `${issuer}/jwks`, userinfo_endpoint: `${issuer}/userinfo` });
    if (req.url === "/jwks") return json({ keys: [jwk] });
    if (req.url === "/userinfo") {
      const sub = JSON.parse(Buffer.from((req.headers.authorization || "").split(".")[1] || "", "base64url").toString() || "{}").sub;
      return json({ sub, groups: users[sub] || [] });
    }
    res.writeHead(404).end();
  });
  issuer = base(server);
  const token = ({ sub = "user-1", aud, iss = issuer, exp = "5m" } = {}) => new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(iss).setSubject(sub).setAudience(aud).setIssuedAt().setExpirationTime(exp).sign(keys.privateKey);
  return { issuer, token, close: () => server.close() };
}
