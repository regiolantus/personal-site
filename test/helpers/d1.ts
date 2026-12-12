// a D1Database stand-in backed by node:sqlite, with every migration in
// migrations/ applied. D1 is SQLite, so the routes' real SQL (json_each,
// RETURNING, ON CONFLICT, numbered parameters) runs unchanged; only the small
// slice of the D1 client API the site uses is implemented.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { fileURLToPath } from "node:url";

// joined as a path: under happy-dom the global URL is one node's fs refuses.
const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "migrations");

type Row = Record<string, unknown>;

export interface D1Meta {
  changes: number;
  last_row_id: number;
  duration: number;
}

export interface D1Result<T = Row> {
  results: T[];
  success: true;
  meta: D1Meta;
}

export class TestD1Statement {
  constructor(
    private readonly db: TestD1Database,
    readonly sql: string,
    readonly params: unknown[] = []
  ) {}

  bind(...values: unknown[]): TestD1Statement {
    return new TestD1Statement(this.db, this.sql, values);
  }

  async first<T = Row>(column?: string): Promise<T | null> {
    const row = this.execute<Row>().results[0];
    if (!row) return null;
    return (column ? row[column] : row) as T;
  }

  async all<T = Row>(): Promise<D1Result<T>> {
    return this.execute<T>();
  }

  async run<T = Row>(): Promise<D1Result<T>> {
    return this.execute<T>();
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    return this.execute<Row>().results.map((r) => Object.values(r) as T);
  }

  /** runs now, synchronously; batch() relies on that to stay inside its transaction. */
  execute<T>(): D1Result<T> {
    this.db.queries.push({ sql: this.sql, params: this.params });
    if (this.db.failNext) {
      const err = this.db.failNext;
      this.db.failNext = null;
      throw err;
    }
    const rule = this.db.failRules.find((r) => r.match.test(this.sql));
    if (rule) throw rule.error;
    const stmt = this.db.sqlite.prepare(this.sql);
    const params = this.params.map(toSqlite);
    if (stmt.columns().length > 0) {
      const results = stmt.all(...params).map((r) => ({ ...r }) as T);
      return { results, success: true, meta: { changes: 0, last_row_id: 0, duration: 0 } };
    }
    const { changes, lastInsertRowid } = stmt.run(...params);
    return {
      results: [],
      success: true,
      meta: { changes: Number(changes), last_row_id: Number(lastInsertRowid), duration: 0 },
    };
  }
}

export class TestD1Database {
  readonly sqlite = new DatabaseSync(":memory:");
  /** every statement run, in order, for asserting on what a route sent. */
  readonly queries: { sql: string; params: unknown[] }[] = [];
  /** when set, the next statement throws this instead of running. */
  failNext: Error | null = null;
  /** statements matching a rule throw its error, every time, until cleared. */
  readonly failRules: { match: RegExp; error: Error }[] = [];

  constructor({ migrate = true } = {}) {
    if (migrate) {
      for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
        this.sqlite.exec(readFileSync(join(MIGRATIONS, file), "utf8"));
      }
    }
  }

  /** makes every statement whose sql matches `match` throw. */
  failOn(match: RegExp, error = new Error("D1_ERROR: injected failure")): void {
    this.failRules.push({ match, error });
  }

  prepare(sql: string): TestD1Statement {
    return new TestD1Statement(this, sql);
  }

  /** all statements in one transaction, as D1 does: one failure rolls back all. */
  async batch<T = Row>(statements: TestD1Statement[]): Promise<D1Result<T>[]> {
    this.sqlite.exec("BEGIN");
    try {
      const out = statements.map((s) => s.execute<T>());
      this.sqlite.exec("COMMIT");
      return out;
    } catch (err) {
      this.sqlite.exec("ROLLBACK");
      throw err;
    }
  }

  async exec(sql: string): Promise<{ count: number; duration: number }> {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }

  /** test-side helper: rows straight from sqlite, bypassing the D1 API. */
  rows<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.sqlite.prepare(sql).all(...params).map((r) => ({ ...r }) as T);
  }

  close(): void {
    this.sqlite.close();
  }
}

function toSqlite(value: unknown): SQLInputValue {
  // D1 refuses undefined; failing loudly here catches a missing bind.
  if (value === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported");
  if (typeof value === "boolean") return value ? 1 : 0;
  return value as SQLInputValue;
}
