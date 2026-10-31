import {
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from "drizzle-orm/sqlite-core";
import type { Issue, Run, RunEvent } from "@petals/contracts";

export const issues = sqliteTable("issues", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  title: text("title").notNull(),
  createdAt: text("created_at").notNull(),
  payload: text("payload", { mode: "json" }).$type<Issue>().notNull(),
});

export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    issueId: text("issue_id")
      .notNull()
      .references(() => issues.id),
    status: text("status").notNull(),
    currentStageId: text("current_stage_id"),
    threadId: text("thread_id"),
    worktreeBranch: text("worktree_branch").notNull(),
    createdAt: text("created_at").notNull(),
    payload: text("payload", { mode: "json" }).$type<Run>().notNull(),
  },
  (table) => [index("runs_created_at_idx").on(table.createdAt)],
);

export const runEvents = sqliteTable(
  "run_events",
  {
    runId: text("run_id")
      .notNull()
      .references(() => runs.id),
    seq: integer("seq").notNull(),
    payload: text("payload", { mode: "json" }).$type<RunEvent>().notNull(),
  },
  (table) => [unique("run_events_run_seq_unique").on(table.runId, table.seq)],
);

export const fakeThreads = sqliteTable(
  "fake_threads",
  {
    projectId: text("project_id").notNull(),
    branch: text("branch").notNull(),
    threadId: text("thread_id").notNull().unique(),
  },
  (table) => [unique().on(table.projectId, table.branch)],
);

export const fakeDeliveries = sqliteTable("fake_deliveries", {
  deliveryKey: text("delivery_key").primaryKey(),
  threadId: text("thread_id").notNull(),
  runId: text("run_id").notNull(),
  messageId: text("message_id").notNull(),
  replyText: text("reply_text").notNull(),
  pendingRequest: integer("pending_request", { mode: "boolean" })
    .notNull()
    .default(false),
  failed: text("failed"),
});

export const fakeCalls = sqliteTable("fake_calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  method: text("method").notNull(),
  deliveryKey: text("delivery_key"),
});
