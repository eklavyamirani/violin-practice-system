// Against a real Postgres with db/migrations applied: TEST_DATABASE_URL as the runtime role, and
// rows already saved for (https://id.test, a) and (https://id.test, b). Skipped without it.
// Setup used for the PR: initdb; CREATE ROLE violin_rt LOGIN NOINHERIT NOBYPASSRLS;
// PGOPTIONS="-c app.runtime_role=violin_rt" psql -1 -f db/migrations/0001-state.sql; put_state for a and b.
import test from "node:test";
import assert from "node:assert/strict";
import { StateStore } from "../store.mjs";

const url = process.env.TEST_DATABASE_URL;

test("each caller reads only their own row, and never writes", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const s = new StateStore(url);
  try {
    const a = await s.read({ iss: "https://id.test", sub: "a" });
    const b = await s.read({ iss: "https://id.test", sub: "b" });
    assert.notDeepEqual(a.doc, b.doc);
    assert.deepEqual(await s.read({ iss: "https://elsewhere", sub: "a" }), { doc: null, version: 0 });
    const c = await s.pool.connect();
    try {
      await c.query("BEGIN READ ONLY");
      await c.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ iss: "https://id.test", sub: "a" })]);
      await assert.rejects(c.query("SELECT api.put_state('{}'::jsonb, 1)"), /read-only transaction/);
    } finally {
      await c.query("ROLLBACK");
      c.release();
    }
  } finally {
    await s.end();
  }
});
