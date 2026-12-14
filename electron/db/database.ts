// Local SQLite storage via Node's built-in `node:sqlite` (no native add-on to install or sign).
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { mkdirSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { MIGRATIONS } from "./migrations";

export type Param = string | number | bigint | null | Uint8Array | boolean | undefined;

const norm = (v: Param): SQLInputValue => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

export class Db {
  private db: DatabaseSync;
  constructor(public readonly path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate() {
    const current = Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
    MIGRATIONS.forEach((sql, i) => {
      const version = i + 1;
      if (version > current) {
        this.tx(() => {
          this.db.exec(sql);
          this.db.exec(`PRAGMA user_version = ${version}`);
        });
      }
    });
  }

  get schemaVersion(): number {
    return Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  }

  run(sql: string, ...params: Param[]) {
    return this.db.prepare(sql).run(...params.map(norm));
  }
  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.db.prepare(sql).get(...params.map(norm)) as T | undefined;
  }
  all<T>(sql: string, ...params: Param[]): T[] {
    return this.db.prepare(sql).all(...params.map(norm)) as T[];
  }
  exec(sql: string) {
    this.db.exec(sql);
  }

  /** Run `fn` in a transaction; rolls back on throw. */
  tx<T>(fn: () => T): T {
    this.db.exec("BEGIN");
    try {
      const r = fn();
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  sizeBytes(): number {
    if (this.path === ":memory:") return 0;
    let n = 0;
    for (const ext of ["", "-wal", "-shm"]) {
      try {
        n += statSync(this.path + ext).size;
      } catch {
        /* file may not exist */
      }
    }
    return n;
  }

  close() {
    this.db.close();
  }
}

export const now = () => new Date().toISOString();
