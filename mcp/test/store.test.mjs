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

test("update saves to the caller's own row with the version it read, and redoes the change after a conflict", { skip: !url && "TEST_DATABASE_URL not set" }, async () => {
  const s = new StateStore(url), other = new StateStore(url);
  const a = { iss: "https://id.test", sub: "a" };
  try {
    const before = await s.read(a), b = await s.read({ iss: "https://id.test", sub: "b" });
    let calls = 0;
    const result = await s.update(a, async (doc) => {
      calls++;
      // The first time, a device saves in between (as a sync would): the put must conflict.
      if (calls === 1) {
        const cur = await other.read(a);
        await other.update(a, (d) => ({ doc: { ...d, xp: (d.xp || 0) + 1 }, result: null }));
        assert.equal((await other.read(a)).version, cur.version + 1);
      }
      return { doc: { ...doc, custom: [...(doc.custom || []), { title: "T" + calls }] }, result: { calls } };
    });
    assert.deepEqual(result, { calls: 2 });
    const after = await s.read(a);
    assert.equal(after.version, before.version + 2);
    assert.equal(after.doc.xp, (before.doc.xp || 0) + 1, "the device's change kept");
    assert.deepEqual(after.doc.custom.map((d) => d.title).slice(-1), ["T2"]);
    assert.deepEqual(await s.read({ iss: "https://id.test", sub: "b" }), b, "nobody else's row touched");
    assert.equal(await s.update(a, () => ({ result: "nothing" })), "nothing");
    assert.equal((await s.read(a)).version, after.version, "no doc: nothing saved");
  } finally {
    await s.end(); await other.end();
  }
});
