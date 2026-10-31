import {
  chmodSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import { asc, desc, eq } from "drizzle-orm";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { project } from "@petals/engine";
import { runEventSchema, type RunEvent } from "@petals/contracts";
import * as schema from "./schema.js";

const migrationPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../drizzle/0000_init.sql",
);

export type EventStoreHandle = ReturnType<typeof openStore>;

export function defaultDatabasePath(env = process.env) {
  const configured = env.PETALS_DB;
  return configured
    ? isAbsolute(configured)
      ? configured
      : resolve(configured)
    : resolve(homedir(), ".petals", "petals.sqlite");
}

export function openStore(path = defaultDatabasePath()) {
  if (path !== ":memory:") {
    const directory = dirname(resolve(path));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const descriptor = openSync(path, "a", 0o600);
    closeSync(descriptor);
    chmodSync(path, 0o600);
    if (resolve(path) === resolve(homedir(), ".petals", "petals.sqlite"))
      chmodSync(directory, 0o700);
  }
  const sqlite = new BetterSqlite3(path);
  sqlite.pragma("foreign_keys = ON");
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("busy_timeout = 5000");
  const version = Number(sqlite.pragma("user_version", { simple: true }));
  if (version > 1) {
    sqlite.close();
    throw new Error(
      `Database schema version ${version} is newer than this server.`,
    );
  }
  if (version < 1) {
    sqlite.exec(readFileSync(migrationPath, "utf8"));
    sqlite.pragma("user_version = 1");
  }
  const db = drizzle(sqlite, { schema });
  let closed = false;
  const ensureOpen = () => {
    if (closed) throw new Error("Event store is closed.");
  };
  const listSync = (runId: string) =>
    db
      .select({ event: schema.runEvents.payload })
      .from(schema.runEvents)
      .where(eq(schema.runEvents.runId, runId))
      .orderBy(asc(schema.runEvents.seq))
      .all()
      .map(({ event }) => runEventSchema.parse(event));

  return {
    db,
    sqlite,
    async append(rawEvent: RunEvent) {
      ensureOpen();
      const event = runEventSchema.parse(rawEvent);
      db.transaction((tx) => {
        const current = tx
          .select({ event: schema.runEvents.payload })
          .from(schema.runEvents)
          .where(eq(schema.runEvents.runId, event.runId))
          .orderBy(asc(schema.runEvents.seq))
          .all()
          .map(({ event: saved }) => runEventSchema.parse(saved));
        if (event.seq !== current.length + 1)
          throw new Error(
            `Expected event ${current.length + 1}, received ${event.seq}.`,
          );
        if (current.length === 0 && event.type !== "run.created")
          throw new Error("The first run event must be run.created.");
        const projection = project([...current, event]);
        if (!projection)
          throw new Error("Run projection has no run.created event.");
        tx.insert(schema.issues)
          .values({
            id: projection.issue.id,
            projectId: projection.issue.projectId,
            title: projection.issue.title,
            createdAt: projection.issue.createdAt,
            payload: projection.issue,
          })
          .onConflictDoNothing()
          .run();
        tx.insert(schema.runs)
          .values({
            id: projection.run.id,
            issueId: projection.run.issueId,
            status: projection.run.status,
            currentStageId: projection.run.currentStageId,
            threadId: projection.run.threadId,
            worktreeBranch: projection.run.worktreeBranch,
            createdAt: projection.run.createdAt,
            payload: projection.run,
          })
          .onConflictDoUpdate({
            target: schema.runs.id,
            set: {
              status: projection.run.status,
              currentStageId: projection.run.currentStageId,
              threadId: projection.run.threadId,
              payload: projection.run,
            },
          })
          .run();
        tx.insert(schema.runEvents)
          .values({
            runId: event.runId,
            seq: event.seq,
            payload: event,
          })
          .run();
      });
    },
    async list(runId: string) {
      ensureOpen();
      return listSync(runId);
    },
    async incompleteRuns() {
      ensureOpen();
      return db
        .select({ runId: schema.runs.id })
        .from(schema.runs)
        .where(eq(schema.runs.status, "running"))
        .all()
        .map(({ runId }) => ({ runId, events: listSync(runId) }));
    },
    async getRun(runId: string) {
      ensureOpen();
      const [row] = db
        .select({ run: schema.runs.payload, issue: schema.issues.payload })
        .from(schema.runs)
        .innerJoin(schema.issues, eq(schema.runs.issueId, schema.issues.id))
        .where(eq(schema.runs.id, runId))
        .limit(1)
        .all();
      return row
        ? { run: row.run, issue: row.issue, events: listSync(runId) }
        : null;
    },
    async listRuns() {
      ensureOpen();
      return db
        .select({ run: schema.runs.payload, issue: schema.issues.payload })
        .from(schema.runs)
        .innerJoin(schema.issues, eq(schema.runs.issueId, schema.issues.id))
        .orderBy(desc(schema.runs.createdAt))
        .all();
    },
    close() {
      if (closed) return;
      closed = true;
      sqlite.close();
    },
  };
}

export type StoreDatabase = BetterSQLite3Database<typeof schema>;
