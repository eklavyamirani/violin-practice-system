// The caller's progress document (db/migrations/0001-state.sql), used the way PostgREST does for
// the page: as the runtime role, with the token's (iss, sub) in request.jwt.claims, through
// api.get_state() and api.put_state(). Row-level security keeps each person to their own row.
// Reads run in a READ ONLY transaction. update() is the only write (add_drills): it saves with
// the version it read, as the app's sync does, and on a conflict reads again and redoes the change.
import pg from "pg";

export class StateStore {
  constructor(databaseUrl) {
    this.pool = new pg.Pool({ connectionString: databaseUrl, max: 3, idleTimeoutMillis: 30000 });
  }

  async read({ iss, sub }) {
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN READ ONLY");
      await c.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ iss, sub })]);
      const { rows } = await c.query("SELECT api.get_state() AS s");
      await c.query("COMMIT");
      return rows[0].s || { doc: null, version: 0 };
    } catch (e) {
      await c.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }

  // change(doc) -> { doc, result }: doc to save (none: save nothing), result to return.
  async update({ iss, sub }, change, tries = 5) {
    for (let i = 0; i < tries; i++) {
      const c = await this.pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ iss, sub })]);
        const cur = (await c.query("SELECT api.get_state() AS s")).rows[0].s || { doc: null, version: 0 };
        const out = await change(cur.doc);
        if (!out.doc) { await c.query("COMMIT"); return out.result; }
        const r = (await c.query("SELECT api.put_state($1::jsonb, $2) AS r", [JSON.stringify(out.doc), cur.version])).rows[0].r;
        await c.query("COMMIT");
        if (r.status === "ok") return out.result;
        // Someone else saved first (a device syncing): read their copy and redo the change.
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }
    throw new Error("progress kept changing while saving; try again");
  }

  async ping() {
    await this.pool.query("SELECT 1");
  }

  end() {
    return this.pool.end();
  }
}
