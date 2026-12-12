// Reads the caller's progress document (db/migrations/0001-state.sql) the way PostgREST does
// for the page: as the runtime role, with the token's (iss, sub) in request.jwt.claims, through
// api.get_state(). Row-level security keeps each person to their own row, and the transaction
// is READ ONLY, so this server cannot change anyone's progress.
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

  async ping() {
    await this.pool.query("SELECT 1");
  }

  end() {
    return this.pool.end();
  }
}
