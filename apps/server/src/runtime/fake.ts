import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  reviewDocumentMaxBytes,
  type Attachment,
  type ModelsResponse,
  type Project,
} from "@petals/contracts";
import type {
  AgentRuntime,
  DeliveryReceipt,
  ThreadLookup,
} from "@petals/engine";
import {
  fakeCalls,
  fakeDeliveries,
  fakeThreads,
  runEvents,
  runs,
} from "../db/schema.js";
import type { StoreDatabase } from "../db/store.js";

const projects: Project[] = [
  { id: "fake-project", name: "Petals fake project", path: "/fake/project" },
];

export type FakeRuntimeOptions = {
  badTurn?: boolean;
  reviewDocuments?: boolean;
  beforeWait?(deliveryKey: string): void | Promise<void>;
  beforeListProjects?(): void | Promise<void>;
  onLaunch?(input: Parameters<AgentRuntime["launchRun"]>[0]): void;
};

type FakeAgentRuntime = AgentRuntime & {
  listProjects(): Promise<Project[]>;
  listModels(): Promise<ModelsResponse["providers"]>;
  uploadAttachment(input: {
    name: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<Attachment>;
  callCounts(): Record<string, number>;
};

export function createFakeRuntime(
  db: StoreDatabase,
  options: FakeRuntimeOptions = {},
): FakeAgentRuntime {
  const recordCall = (method: string, deliveryKey: string | null = null) =>
    db.insert(fakeCalls).values({ method, deliveryKey }).run();
  const reviewDocuments =
    options.reviewDocuments ?? process.env.PETALS_FAKE_REVIEW_DOCUMENTS === "1";
  const exhaustedFixture = process.env.PETALS_FAKE_EXHAUSTED === "1";
  const fakeReply = (prompt: string) => {
    if (options.badTurn && prompt.includes("study/SKILL.md"))
      return "No petals block.";
    if (prompt.includes("study/SKILL.md"))
      return petals("done", "Study is complete.");
    if (!reviewDocuments) {
      if (
        prompt.includes("spec/SKILL.md") ||
        prompt.includes("Revise the outline:")
      )
        return petals("needs_input", "Outline is ready.", "Approve the outline.");
      if (prompt.includes("Outline approved."))
        return petals("needs_input", "Spec is ready.", "Approve the spec.");
      return petals("done", "Work is complete.");
    }
    if (prompt.includes("spec/SKILL.md"))
      return reviewDocument(
        "Review Documents Outline",
        "Outline is ready.",
        "Approve the outline.",
      );
    if (
      prompt.startsWith("Revise the spec:") &&
      prompt.includes("[fixture: oversized-review]")
    )
      return oversizedReviewDocument();
    if (prompt.startsWith("Revise the outline:"))
      return reviewDocument(
        "Review Documents Outline Revision",
        "Outline is ready.",
        "Approve the outline.",
      );
    if (prompt.includes("Outline approved."))
      return reviewDocument(
        "Review Documents Spec",
        "Spec is ready.",
        "Approve the spec.",
      );
    if (prompt.startsWith("Revise the spec:"))
      return reviewDocument(
        "Review Documents Spec Revision",
        "Spec is ready.",
        "Approve the spec.",
        true,
      );
    return petals("done", "Work is complete.");
  };
  let attachmentNumber = 0;
  const receipt = (deliveryKey: string, threadId: string, prompt: string) => {
    const [saved] = db
      .select()
      .from(fakeDeliveries)
      .where(eq(fakeDeliveries.deliveryKey, deliveryKey))
      .limit(1)
      .all();
    if (saved) return saved;
    const runId = `fake-run-${randomUUID()}`;
    const messageId = `fake-message-${randomUUID()}`;
    db.insert(fakeDeliveries)
      .values({
        deliveryKey,
        threadId,
        runId,
        messageId,
        replyText: fakeReply(prompt),
      })
      .run();
    return db
      .select()
      .from(fakeDeliveries)
      .where(eq(fakeDeliveries.deliveryKey, deliveryKey))
      .get()!;
  };

  return {
    async listProjects() {
      await options.beforeListProjects?.();
      return projects;
    },
    async listModels() {
      return [
        {
          instanceId: "fake-codex-instance",
          name: "Codex Main",
          kind: "codex",
          models: [{ id: "gpt-6.1-sol", label: "GPT-6.1 Sol" }],
        },
        {
          instanceId: "fake-claude-instance",
          name: "Claude Main",
          kind: "claude",
          models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }],
        },
      ];
    },
    async uploadAttachment({ name, mimeType, bytes }) {
      attachmentNumber += 1;
      return {
        type: /^image\/(gif|jpeg|png|webp)$/i.test(mimeType) ? "image" : "file",
        id: `fake-attachment-${attachmentNumber}`,
        name,
        mimeType,
        sizeBytes: bytes.byteLength,
      };
    },
    async launchRun(input) {
      const { projectId, branch, prompt, deliveryKey } = input;
      options.onLaunch?.(input);
      const [existing] = db
        .select()
        .from(fakeThreads)
        .where(
          and(
            eq(fakeThreads.projectId, projectId),
            eq(fakeThreads.branch, branch),
          ),
        )
        .limit(1)
        .all();
      if (existing) {
        const saved = receipt(deliveryKey, existing.threadId, prompt);
        return {
          threadId: existing.threadId,
          receipt: { runId: saved.runId, messageId: saved.messageId },
        };
      }
      const threadId = `fake-thread-${randomUUID()}`;
      db.insert(fakeThreads).values({ projectId, branch, threadId }).run();
      recordCall("launchRun", deliveryKey);
      const saved = receipt(deliveryKey, threadId, prompt);
      return {
        threadId,
        receipt: { runId: saved.runId, messageId: saved.messageId },
      };
    },
    async findThreadByBranch(projectId, branch): Promise<ThreadLookup> {
      recordCall("findThreadByBranch");
      const [thread] = db
        .select()
        .from(fakeThreads)
        .where(
          and(
            eq(fakeThreads.projectId, projectId),
            eq(fakeThreads.branch, branch),
          ),
        )
        .limit(1)
        .all();
      if (!thread) return { status: "not_found" };
      const [delivery] = db
        .select()
        .from(fakeDeliveries)
        .where(eq(fakeDeliveries.threadId, thread.threadId))
        .limit(1)
        .all();
      if (!delivery)
        return {
          status: "ambiguous",
          reason: "Fake launch receipt is missing.",
        };
      return {
        status: "found",
        threadId: thread.threadId,
        receipt: { runId: delivery.runId, messageId: delivery.messageId },
      };
    },
    async send(threadId, text, deliveryKey): Promise<DeliveryReceipt> {
      const [saved] = db
        .select()
        .from(fakeDeliveries)
        .where(eq(fakeDeliveries.deliveryKey, deliveryKey))
        .limit(1)
        .all();
      if (saved) return { runId: saved.runId, messageId: saved.messageId };
      recordCall("send", deliveryKey);
      const delivery = receipt(deliveryKey, threadId, text);
      return { runId: delivery.runId, messageId: delivery.messageId };
    },
    async reconcileSend(threadId, deliveryKey) {
      recordCall("reconcileSend", deliveryKey);
      const [saved] = db
        .select()
        .from(fakeDeliveries)
        .where(
          and(
            eq(fakeDeliveries.threadId, threadId),
            eq(fakeDeliveries.deliveryKey, deliveryKey),
          ),
        )
        .limit(1)
        .all();
      return saved
        ? {
            status: "found",
            receipt: { runId: saved.runId, messageId: saved.messageId },
          }
        : { status: "not_found" };
    },
    async waitForTurn(threadId, runId) {
      const [saved] = db
        .select()
        .from(fakeDeliveries)
        .where(
          and(
            eq(fakeDeliveries.threadId, threadId),
            eq(fakeDeliveries.runId, runId),
          ),
        )
        .limit(1)
        .all();
      recordCall("waitForTurn", saved?.deliveryKey ?? null);
      if (saved) await options.beforeWait?.(saved.deliveryKey);
      return saved
        ? {
            runId,
            replyText: saved.replyText,
            pendingRequest: saved.pendingRequest,
            ...(saved.failed ? { failed: saved.failed } : {}),
          }
        : { runId, replyText: "", failed: "Fake turn receipt not found." };
    },
    async waitUntilThreadIdle(threadId) {
      const [count] = db
        .select({ count: sql<number>`count(*)` })
        .from(fakeCalls)
        .where(eq(fakeCalls.method, "waitUntilThreadIdle"))
        .all();
      recordCall("waitUntilThreadIdle");
      if ((count?.count ?? 0) === 0) {
        const [delivery] = db
          .select({ runId: fakeDeliveries.runId })
          .from(fakeDeliveries)
          .where(eq(fakeDeliveries.threadId, threadId))
          .limit(1)
          .all();
        return delivery
          ? { status: "active", runId: delivery.runId }
          : { status: "idle" };
      }
      return { status: "idle" };
    },
    async activeChildren() {
      const [count] = db
        .select({ count: sql<number>`count(*)` })
        .from(fakeCalls)
        .where(eq(fakeCalls.method, "activeChildren"))
        .all();
      recordCall("activeChildren");
      return (count?.count ?? 0) === 0 ? 1 : 0;
    },
    async configureModel() {
      recordCall("configureModel");
    },
    async readShipProgress(threadId) {
      const [count] = db
        .select({ count: sql<number>`count(*)` })
        .from(fakeCalls)
        .where(eq(fakeCalls.method, "readShipProgress"))
        .all();
      recordCall("readShipProgress");
      if (exhaustedFixture) {
        const run = db
          .select({ id: runs.id })
          .from(runs)
          .where(eq(runs.threadId, threadId))
          .get();
        const exhaustedTaskGranted = run
          ? db
              .select({ payload: runEvents.payload })
              .from(runEvents)
              .where(eq(runEvents.runId, run.id))
              .all()
              .some(
                ({ payload }) =>
                  payload.type === "ship.passes_granted" && payload.task === 9,
              )
          : false;
        return [
          { task: 8, pass: 1, budget: 3, status: "accepted" },
          exhaustedTaskGranted
            ? { task: 9, pass: 4, budget: 5, status: "accepted" }
            : { task: 9, pass: 3, budget: 3, status: "exhausted" },
        ];
      }
      return (count?.count ?? 0) < 2
        ? [{ task: 8, pass: 1, budget: 3, status: "in progress" }]
        : [{ task: 8, pass: 1, budget: 3, status: "accepted" }];
    },
    async pickInstance(kind) {
      recordCall(`pickInstance:${kind}`);
      return `fake-${kind}-instance`;
    },
    async interrupt() {
      recordCall("interrupt");
    },
    callCounts() {
      return Object.fromEntries(
        db
          .select({ method: fakeCalls.method, count: sql<number>`count(*)` })
          .from(fakeCalls)
          .groupBy(fakeCalls.method)
          .all()
          .map(({ method, count }) => [method, count]),
      );
    },
  };
}

function petals(
  status: "done" | "needs_input",
  summary: string,
  question?: string,
) {
  return `\`\`\`petals\n${JSON.stringify({ status, summary, ...(question ? { question } : {}) })}\n\`\`\``;
}

function reviewDocument(
  title: string,
  summary: string,
  question: string,
  long = false,
) {
  const sections = long
    ? Array.from(
        { length: 12 },
        (_, index) =>
          `### Requirement ${index + 1}\n\nThe run keeps the complete Markdown snapshot with its stage, revision, and source output identity. Refreshing or restarting the server reads the same immutable event log entry. Approval must continue to reference the currently displayed document revision.`,
      ).join("\n\n")
    : "## Scope\n\nCapture complete review documents from workflow replies and retain a stable snapshot for approval.\n\n## User flow\n\nShow the current proposal beside its approval controls. Keep earlier versions available for comparison, but do not accept approval from a historical version.";
  const markdown = [
    `# ${title}`,
    "",
    "A deterministic fake workflow fixture for reviewing documents in Petals.",
    "",
    "## API and persistence",
    "",
    "Document content is stored in the run event log with its source output identity and revision.",
    "",
    "| Case | Expected behavior |",
    "| --- | --- |",
    "| Current revision | Approval can be accepted |",
    "| Stale revision | Approval returns 409 |",
    "| Summary-only stage | No document is created |",
    "",
    "## Safe rendering examples",
    "",
    "[Unsafe example](javascript:alert(1))",
    "",
    "<script>window.compromised = true</script>",
    "",
    sections,
  ].join("\n");
  return `${markdown}\n\n${petals("needs_input", summary, question)}`;
}

function oversizedReviewDocument() {
  return `# Oversized Review Fixture\n\n${"x".repeat(reviewDocumentMaxBytes)}\n\n${petals("needs_input", "Spec is ready.", "Approve the spec.")}`;
}
