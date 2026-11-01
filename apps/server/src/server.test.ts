import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import BetterSqlite3 from "better-sqlite3";
import { createServer, startServer } from "./server.js";
import { fakeCalls } from "./db/schema.js";
import type { FakeRuntimeOptions } from "./runtime/fake.js";
import type { RunEvent } from "@petals/contracts";

type CapturedReviewDocument = Extract<RunEvent, { type: "review.document.captured" }>;

const contexts: Awaited<ReturnType<typeof createServer>>[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const context of contexts.splice(0)) await context.close();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function setup(
  options: Pick<
    FakeRuntimeOptions,
    "badTurn" | "beforeWait" | "beforeListProjects" | "onLaunch"
  > = {},
) {
  const directory = await mkdtemp(join(tmpdir(), "petals-server-"));
  directories.push(directory);
  const dbPath = join(directory, "petals.sqlite");
  const context = await createServer({
    dbPath,
    runtimeMode: "fake",
    ...options,
    fakeBadTurn: options.badTurn,
    fakeBeforeWait: options.beforeWait,
    fakeBeforeListProjects: options.beforeListProjects,
    fakeOnLaunch: options.onLaunch,
  });
  contexts.push(context);
  return { ...context, dbPath };
}

async function createIssue(
  app: Awaited<ReturnType<typeof createServer>>["app"],
) {
  const response = await app.request("/api/issues", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Add a helper",
      body: "Implement a small helper.",
      projectId: "fake-project",
    }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { run: { id: string } };
}

async function waitForRun(
  app: Awaited<ReturnType<typeof createServer>>["app"],
  runId: string,
  predicate: (
    events: Array<{ type: string; actionId?: string; seq: number }>,
    status: string,
  ) => boolean,
  timeoutMs = 3_000,
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await app.request(`/api/runs/${runId}`);
    const result = (await response.json()) as {
      run: { status: string; threadId: string | null };
      events: Array<{ type: string; actionId?: string; seq: number }>;
    };
    if (predicate(result.events, result.run.status)) return result;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for fake run events.");
}

async function postApproval(
  app: Awaited<ReturnType<typeof createServer>>["app"],
  runId: string,
  actionId: string,
  decision: "approve" | "changes_requested",
  reviewedDocument?: {
    runId: string;
    stageId: string;
    actionId: string;
    documentId: string;
    revision: number;
  },
) {
  return app.request(`/api/runs/${runId}/approvals/${actionId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      decision,
      comment: "Keep the change focused.",
      ...(reviewedDocument ? { reviewedDocument } : {}),
    }),
  });
}

async function postPassGrant(
  app: Awaited<ReturnType<typeof createServer>>["app"],
  runId: string,
  task: string | number,
  passes: number,
) {
  return app.request(`/api/runs/${runId}/tasks/${task}/passes`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passes }),
  });
}

function eventSeqs(chunk: Uint8Array) {
  return new TextDecoder()
    .decode(chunk)
    .split("\n")
    .flatMap((line) => {
      const match = /^id: (\d+)$/.exec(line);
      return match ? [Number(match[1])] : [];
    });
}

describe("server API and runtime wiring", () => {
  it("validates pass grants and rejects grants while a run is active", async () => {
    const context = await setup();
    expect(
      (await postPassGrant(context.app, "missing-run", 9, 1)).status,
    ).toBe(404);

    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect((await postPassGrant(context.app, run.id, "nope", 1)).status).toBe(
      400,
    );
    expect((await postPassGrant(context.app, run.id, 9, 0)).status).toBe(400);
    expect((await postPassGrant(context.app, run.id, 9, 1)).status).toBe(409);
  });

  it("recovers a granted fake Ship run after restart without resending its prompt", async () => {
    const oldExhausted = process.env.PETALS_FAKE_EXHAUSTED;
    process.env.PETALS_FAKE_EXHAUSTED = "1";
    const paused = deferred<void>();
    const reachedGrantSend = deferred<string>();
    try {
      const firstContext = await setup({
        beforeWait: async (deliveryKey) => {
          if (!deliveryKey.endsWith(":send-ship-prompt:round-1")) return;
          reachedGrantSend.resolve(deliveryKey);
          await paused.promise;
        },
      });
      const { run } = await createIssue(firstContext.app);
      await waitForRun(firstContext.app, run.id, (events) =>
        events.some(
          (event) =>
            event.type === "action.started" &&
            event.actionId === "approve-outline",
        ),
      );
      expect(
        (await postApproval(firstContext.app, run.id, "approve-outline", "approve"))
          .status,
      ).toBe(200);
      await waitForRun(firstContext.app, run.id, (events) =>
        events.some(
          (event) =>
            event.type === "action.started" &&
            event.actionId === "approve-spec",
        ),
      );
      expect(
        (await postApproval(firstContext.app, run.id, "approve-spec", "approve"))
          .status,
      ).toBe(200);
      const first = await waitForRun(
        firstContext.app,
        run.id,
        (_events, status) => status === "succeeded",
        10_000,
      );
      const firstProgress = first.events.find(
        (event) => event.type === "ship.task_progress",
      ) as {
        tasks?: Array<{
          task: number;
          pass: number;
          budget: number;
          status: string;
        }>;
      } | undefined;
      expect(firstProgress?.tasks).toEqual([
        { task: 8, pass: 1, budget: 3, status: "accepted" },
        { task: 9, pass: 3, budget: 3, status: "exhausted" },
      ]);

      const grant = await postPassGrant(firstContext.app, run.id, 9, 2);
      expect(grant.status).toBe(200);
      expect((await grant.json()).run.status).toBe("running");
      expect(await reachedGrantSend.promise).toContain(
        ":send-ship-prompt:round-1",
      );
      const sendCountBeforeRestart = fakeCallCounts(firstContext).send;
      await firstContext.close();
      paused.resolve();

      const context = await createServer({
        dbPath: firstContext.dbPath,
        runtimeMode: "fake",
      });
      contexts.push(context);
      const completed = await waitForRun(
        context.app,
        run.id,
        (events, status) =>
          status === "succeeded" &&
          events.filter((event) => event.type === "run.succeeded").length ===
            2,
        10_000,
      );
      const lastProgress = completed.events
        .filter((event) => event.type === "ship.task_progress")
        .at(-1) as {
        tasks?: Array<{
          task: number;
          pass: number;
          budget: number;
          status: string;
        }>;
      } | undefined;
      expect(lastProgress?.tasks).toEqual([
        { task: 8, pass: 1, budget: 3, status: "accepted" },
        { task: 9, pass: 4, budget: 5, status: "accepted" },
      ]);
      const roundKeys = completed.events
        .filter((event) => event.type === "action.started")
        .map((event) => (event as { idempotencyKey?: string }).idempotencyKey)
        .filter((key): key is string => Boolean(key));
      for (const suffix of [
        ":configure-ship:round-1",
        ":ship:round-1",
        ":send-ship-prompt:round-1",
        ":configure-return:round-1",
      ])
        expect(roundKeys.some((key) => key.endsWith(suffix))).toBe(true);
      const sentKeys = context.store.db
        .select({ deliveryKey: fakeCalls.deliveryKey })
        .from(fakeCalls)
        .where(sql`${fakeCalls.method} = 'send'`)
        .all()
        .map(({ deliveryKey }) => deliveryKey);
      expect(
        sentKeys.some((key) => key?.endsWith(":send-ship-prompt:round-1")),
      ).toBe(true);
      expect(fakeCallCounts(context).send).toBe(sendCountBeforeRestart);
    } finally {
      paused.resolve();
      if (oldExhausted === undefined) delete process.env.PETALS_FAKE_EXHAUSTED;
      else process.env.PETALS_FAKE_EXHAUSTED = oldExhausted;
    }
  }, 20_000);

  it("lists models, stores uploaded PNG metadata, launches with it, and keeps JSON creation", async () => {
    const launches: Parameters<
      NonNullable<FakeRuntimeOptions["onLaunch"]>
    >[0][] = [];
    const context = await setup({ onLaunch: (input) => launches.push(input) });
    const models = await context.app.request("/api/models");
    expect(models.status).toBe(200);
    expect(await models.json()).toMatchObject({
      providers: [
        {
          instanceId: "fake-codex-instance",
          models: [{ id: "gpt-6.1-sol" }],
        },
        { instanceId: "fake-claude-instance", models: [{ id: "claude-opus-5-5" }] },
      ],
    });

    const form = new FormData();
    form.set("title", "Inspect this image");
    form.set("body", "Use the attached screenshot.");
    form.set("projectId", "fake-project");
    form.set(
      "modelSelection",
      JSON.stringify({ instanceId: "fake-codex-instance", model: "gpt-6.1-sol" }),
    );
    form.append(
      "attachments",
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }),
      "diagram.png",
    );
    const created = await context.app.request("/api/issues", {
      method: "POST",
      body: form,
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      issue: { id: string; attachments: unknown[] };
      run: { id: string };
    };
    expect(createdBody.issue.attachments).toEqual([
      {
        type: "image",
        id: "fake-attachment-1",
        name: "diagram.png",
        mimeType: "image/png",
        sizeBytes: 4,
      },
    ]);
    await waitForRun(context.app, createdBody.run.id, (events) =>
      events.some((event) => event.type === "action.started"),
    );
    expect(launches[0]).toMatchObject({
      modelSelection: {
        instanceId: "fake-codex-instance",
        model: "gpt-6.1-sol",
      },
      attachments: createdBody.issue.attachments,
    });

    const json = await context.app.request("/api/issues", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Legacy JSON",
        body: "Still works.",
        projectId: "fake-project",
      }),
    });
    expect(json.status).toBe(201);
  });

  it("rejects nine multipart files and model selections the model list does not contain", async () => {
    const context = await setup();
    const tooMany = new FormData();
    tooMany.set("title", "Too many");
    tooMany.set("body", "");
    tooMany.set("projectId", "fake-project");
    for (let index = 0; index < 9; index++)
      tooMany.append("attachments", new Blob(["x"]), `file-${index}.txt`);
    expect(
      (
        await context.app.request("/api/issues", {
          method: "POST",
          body: tooMany,
        })
      ).status,
    ).toBe(400);

    const unknown = new FormData();
    unknown.set("title", "Unknown model");
    unknown.set("body", "");
    unknown.set("projectId", "fake-project");
    unknown.set(
      "modelSelection",
      JSON.stringify({ instanceId: "fake-codex-instance", model: "not-listed" }),
    );
    const unknownResponse = await context.app.request("/api/issues", {
      method: "POST",
      body: unknown,
    });
    expect(unknownResponse.status).toBe(400);
    expect(await unknownResponse.json()).toEqual({ error: "Model not available." });
    const invalidSelection = new FormData();
    invalidSelection.set("title", "Malformed model");
    invalidSelection.set("body", "");
    invalidSelection.set("projectId", "fake-project");
    invalidSelection.set(
      "modelSelection",
      JSON.stringify({
        instanceId: "fake-codex-instance",
        model: "gpt-6.1-sol",
        extra: true,
      }),
    );
    expect(
      (
        await context.app.request("/api/issues", {
          method: "POST",
          body: invalidSelection,
        })
      ).status,
    ).toBe(400);
    const runs = await context.app.request("/api/runs");
    expect(((await runs.json()) as { runs: unknown[] }).runs).toHaveLength(0);
  });

  it("does not create a run when an attachment upload fails and maps model-list failures to 502", async () => {
    const context = await setup();
    context.runtime.uploadAttachment = async () => {
      throw new Error("upload unavailable");
    };
    const form = new FormData();
    form.set("title", "Upload failure");
    form.set("body", "");
    form.set("projectId", "fake-project");
    form.append(
      "attachments",
      new Blob(["content"], { type: "text/plain" }),
      "note.txt",
    );
    const response = await context.app.request("/api/issues", {
      method: "POST",
      body: form,
    });
    expect(response.status).toBe(502);
    const runs = await context.app.request("/api/runs");
    expect(((await runs.json()) as { runs: unknown[] }).runs).toHaveLength(0);

    context.runtime.uploadAttachment = async () => {
      const error = new Error("Images must be 10 MB or smaller.");
      error.name = "T3ClientError";
      throw error;
    };
    const sizeRejected = await context.app.request("/api/issues", {
      method: "POST",
      body: form,
    });
    expect(sizeRejected.status).toBe(400);

    context.runtime.listModels = async () => {
      throw new Error("offline");
    };
    const models = await context.app.request("/api/models");
    expect(models.status).toBe(502);
    expect(await models.json()).toEqual({ error: "Could not load models." });
  });

  it("serves run-scoped review document metadata and content and requires the current revision for approval", async () => {
    const context = await setup();
    const waitForTurn = context.runtime.waitForTurn.bind(context.runtime);
    context.runtime.waitForTurn = async (threadId, runId) => {
      const result = await waitForTurn(threadId, runId);
      return result.replyText.includes('"summary":"Spec is ready."')
        ? {
            ...result,
            replyText: `# Current proposal\n\nRead this exact revision.\n\n${result.replyText}`,
          }
        : result;
    };
    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect(
      (await postApproval(context.app, run.id, "approve-outline", "approve"))
        .status,
    ).toBe(200);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ) && events.some((event) => event.type === "review.document.captured"),
    );

    const listResponse = await context.app.request(
      `/api/runs/${run.id}/review-documents`,
    );
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      documents: Array<{
        runId: string;
        stageId: string;
        actionId: string;
        documentId: string;
        revision: number;
        title: string;
      }>;
      pendingApproval: {
        actionId: string;
        documentRequired: boolean;
        document: {
          runId: string;
          stageId: string;
          actionId: string;
          documentId: string;
          revision: number;
        };
      };
    };
    const document = listed.documents[0]!;
    expect(document).toMatchObject({ title: "Current proposal", revision: 1 });
    expect(listed.pendingApproval).toMatchObject({
      actionId: "approve-spec",
      documentRequired: true,
      document: { documentId: document.documentId, revision: document.revision },
    });

    const contentResponse = await context.app.request(
      `/api/runs/${run.id}/review-documents/${encodeURIComponent(document.documentId)}`,
    );
    expect(contentResponse.status).toBe(200);
    expect(await contentResponse.json()).toMatchObject({
      document: {
        documentId: document.documentId,
        markdown: "# Current proposal\n\nRead this exact revision.",
      },
    });
    const other = await createIssue(context.app);
    const isolated = await context.app.request(
      `/api/runs/${other.run.id}/review-documents/${encodeURIComponent(document.documentId)}`,
    );
    expect(isolated.status).toBe(404);

    const before = await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ),
    );
    const missingToken = await postApproval(
      context.app,
      run.id,
      "approve-spec",
      "approve",
    );
    expect(missingToken.status).toBe(409);
    expect(await missingToken.json()).toMatchObject({
      error: expect.stringContaining("Refresh and review"),
    });
    const reviewedDocument = {
      runId: document.runId,
      stageId: document.stageId,
      actionId: document.actionId,
      documentId: document.documentId,
      revision: document.revision,
    };
    expect(
      (
        await postApproval(context.app, run.id, "approve-spec", "approve", {
          ...reviewedDocument,
          runId: "another-run",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await postApproval(context.app, run.id, "approve-spec", "approve", {
          ...reviewedDocument,
          actionId: "another-stage-action",
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await postApproval(context.app, run.id, "approve-spec", "approve", {
          ...reviewedDocument,
          revision: 2,
        })
      ).status,
    ).toBe(409);
    const after = await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ),
    );
    expect(after.events).toHaveLength(before.events.length);

    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "approve",
          reviewedDocument,
        )
      ).status,
    ).toBe(200);
  });

  it("blocks stale and unavailable revisions but still accepts changes requests", async () => {
    const context = await setup();
    const waitForTurn = context.runtime.waitForTurn.bind(context.runtime);
    context.runtime.waitForTurn = async (threadId, runId) => {
      const result = await waitForTurn(threadId, runId);
      return result.replyText.includes('"summary":"Spec is ready."')
        ? {
            ...result,
            replyText: `# First proposal\n\nCurrent content.\n\n${result.replyText}`,
          }
        : result;
    };
    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    await postApproval(context.app, run.id, "approve-outline", "approve");
    let state = await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ) && events.some((event) => event.type === "review.document.captured"),
    );
    const first = state.events.find(
      (event) => event.type === "review.document.captured",
    ) as CapturedReviewDocument | undefined;
    if (!first) throw new Error("Missing document");

    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "changes_requested",
        )
      ).status,
    ).toBe(200);
    state = await waitForRun(context.app, run.id, (events) =>
      events.filter(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ).length >= 2,
    );
    const docsResponse = await context.app.request(
      `/api/runs/${run.id}/review-documents`,
    );
    const docs = (await docsResponse.json()) as {
      documents: Array<{ documentId: string; revision: number }>;
      pendingApproval: { documentRequired: boolean; unavailableReason?: string };
    };
    expect(docs.pendingApproval).toMatchObject({
      documentRequired: true,
      unavailableReason: "missing",
    });
    expect(docs.documents).toHaveLength(1);
    const beforeStale = state.events.length;
    const stale = await postApproval(
      context.app,
      run.id,
      "approve-spec",
      "approve",
      {
        runId: first.runId,
        stageId: first.stageId,
        actionId: first.actionId,
        documentId: first.documentId,
        revision: first.revision,
      },
    );
    expect(stale.status).toBe(409);
    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "approve",
        )
      ).status,
    ).toBe(409);
    const stillPending = await waitForRun(context.app, run.id, (events) =>
      events.filter(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ).length >= 2,
    );
    expect(stillPending.events).toHaveLength(beforeStale);
    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "changes_requested",
        )
      ).status,
    ).toBe(200);
  });

  it("rejects an older captured document after a newer revision is pending", async () => {
    const context = await setup();
    const waitForTurn = context.runtime.waitForTurn.bind(context.runtime);
    context.runtime.waitForTurn = async (threadId, runId) => {
      const result = await waitForTurn(threadId, runId);
      if (result.replyText.includes('"summary":"Spec is ready."'))
        return {
          ...result,
          replyText: `# Revision one\n\nFirst content.\n\n${result.replyText}`,
        };
      if (result.replyText.includes('"summary":"Work is complete."'))
        return {
          ...result,
          replyText:
            '# Revision two\n\nSecond content.\n\n```petals {"status":"needs_input","summary":"Revised proposal is ready."} ```',
        };
      return result;
    };
    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    await postApproval(context.app, run.id, "approve-outline", "approve");
    let state = await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ) && events.some((event) => event.type === "review.document.captured"),
    );
    const first = state.events.find(
      (event) => event.type === "review.document.captured",
    ) as CapturedReviewDocument | undefined;
    if (!first) throw new Error("Missing first document");
    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "changes_requested",
        )
      ).status,
    ).toBe(200);
    state = await waitForRun(context.app, run.id, (events) =>
      events.filter(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ).length >= 2 &&
      events.filter((event) => event.type === "review.document.captured").length === 2,
    );
    const documents = state.events.filter(
      (event) => event.type === "review.document.captured",
    ) as CapturedReviewDocument[];
    const second = documents[1];
    if (!second) throw new Error("Missing second document");
    expect(second.revision).toBe(2);
    const oldToken = {
      runId: first.runId,
      stageId: first.stageId,
      actionId: first.actionId,
      documentId: first.documentId,
      revision: first.revision,
    };
    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-spec",
          "approve",
          oldToken,
        )
      ).status,
    ).toBe(409);
    expect(
      (
        await postApproval(context.app, run.id, "approve-spec", "approve", {
          runId: second.runId,
          stageId: second.stageId,
          actionId: second.actionId,
          documentId: second.documentId,
          revision: second.revision,
        })
      ).status,
    ).toBe(200);
  });

  it("does not permit approving a document rejected for exceeding the capture limit", async () => {
    const context = await setup();
    const waitForTurn = context.runtime.waitForTurn.bind(context.runtime);
    context.runtime.waitForTurn = async (threadId, runId) => {
      const result = await waitForTurn(threadId, runId);
      return result.replyText.includes('"summary":"Spec is ready."')
        ? { ...result, replyText: `${"x".repeat(256 * 1024 + 1)}\n${result.replyText}` }
        : result;
    };
    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    await postApproval(context.app, run.id, "approve-outline", "approve");
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ) && events.some((event) => event.type === "review.document.rejected"),
    );
    const response = await context.app.request(
      `/api/runs/${run.id}/review-documents`,
    );
    const body = (await response.json()) as {
      pendingApproval: { documentRequired: boolean; unavailableReason?: string };
    };
    expect(body.pendingApproval).toMatchObject({
      documentRequired: true,
      unavailableReason: "rejected",
    });
    expect(
      (
        await postApproval(context.app, run.id, "approve-spec", "approve")
      ).status,
    ).toBe(409);
  });

  it("persists the complete captured Markdown event across a server restart", async () => {
    const context = await setup();
    const waitForTurn = context.runtime.waitForTurn.bind(context.runtime);
    context.runtime.waitForTurn = async (threadId, runId) => {
      const result = await waitForTurn(threadId, runId);
      return result.replyText.includes('"summary":"Spec is ready."')
        ? {
            ...result,
            replyText: [
              "# Persisted proposal",
              "",
              "The full Markdown body survives the database reload.",
              "```ts",
              "const safe = true;",
              "```",
              "",
              result.replyText,
            ].join("\n"),
          }
        : result;
    };
    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect(
      (
        await postApproval(context.app, run.id, "approve-outline", "approve")
      ).status,
    ).toBe(200);
    const state = await waitForRun(context.app, run.id, (events) =>
      events.some((event) => event.type === "review.document.captured"),
    );
    const document = state.events.find(
      (event) => event.type === "review.document.captured",
    );
    expect(document).toMatchObject({
      type: "review.document.captured",
      title: "Persisted proposal",
      stageId: "spec",
      actionId: "spec-turn",
      revision: 1,
      markdown:
        "# Persisted proposal\n\nThe full Markdown body survives the database reload.\n```ts\nconst safe = true;\n```",
    });
    await context.close();

    const restarted = await createServer({
      dbPath: context.dbPath,
      runtimeMode: "fake",
    });
    contexts.push(restarted);
    const response = await restarted.app.request(`/api/runs/${run.id}`);
    expect(response.status).toBe(200);
    const persisted = (await response.json()) as {
      events: unknown[];
    };
    expect(
      persisted.events.find(
        (event) =>
          typeof event === "object" &&
          event !== null &&
          "type" in event &&
          event.type === "review.document.captured",
      ),
    ).toEqual(document);
  });

  it("runs an issue through changes, both approval gates, ship, and SSE replay/live without gaps", async () => {
    const context = await setup();
    const projectResponse = await context.app.request("/api/projects");
    expect(projectResponse.status).toBe(200);
    expect(await projectResponse.json()).toEqual({
      projects: [
        {
          id: "fake-project",
          name: "Petals fake project",
          path: "/fake/project",
        },
      ],
    });

    const { run } = await createIssue(context.app);
    let state = await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    const replayCursor = state.events[0] ? 1 : 0;
    const sse = await context.app.request(`/api/runs/${run.id}/events`, {
      headers: { "last-event-id": String(replayCursor) },
    });
    expect(sse.headers.get("content-type")).toContain("text/event-stream");
    const reader = sse.body!.getReader();
    const replayed: number[] = [];
    while (replayed.length < state.events.length - replayCursor) {
      const { value, done } = await reader.read();
      expect(done).toBe(false);
      if (value) replayed.push(...eventSeqs(value));
    }
    expect(replayed).toEqual(
      state.events
        .map((event) => event.seq)
        .filter((seq) => seq > replayCursor),
    );

    expect(
      (
        await postApproval(
          context.app,
          run.id,
          "approve-outline",
          "changes_requested",
        )
      ).status,
    ).toBe(200);
    state = await waitForRun(context.app, run.id, (events) => {
      const change = events.find(
        (event) => event.type === "approval.changes_requested",
      );
      return Boolean(
        change &&
        events.some(
          (event) =>
            event.type === "action.started" &&
            event.actionId === "approve-outline" &&
            event.seq > change.seq,
        ),
      );
    });
    const { value: live, done } = await reader.read();
    expect(done).toBe(false);
    const liveSeqs = live ? eventSeqs(live) : [];
    expect(liveSeqs[0]).toBe(replayed.at(-1)! + 1);

    expect(
      (await postApproval(context.app, run.id, "approve-outline", "approve"))
        .status,
    ).toBe(200);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ),
    );
    expect(
      (await postApproval(context.app, run.id, "approve-spec", "approve"))
        .status,
    ).toBe(200);
    state = await waitForRun(
      context.app,
      run.id,
      (_events, status) => status === "succeeded",
      10_000,
    );
    expect(state.events.map((event) => event.type)).toContain(
      "ship.task_progress",
    );
    expect(state.events.at(-1)?.type).toBe("run.succeeded");
    expect(
      state.events.some((event) => event.type.startsWith("review.document.")),
    ).toBe(false);
    const calls = fakeCallCounts(context);
    expect(calls.launchRun).toBe(1);
    expect(calls.waitUntilThreadIdle).toBeGreaterThanOrEqual(2);
    expect(calls.activeChildren).toBeGreaterThanOrEqual(3);
    expect(calls.configureModel).toBe(2);
    expect(calls["pickInstance:codex"]).toBe(1);
    expect(calls["pickInstance:claude"]).toBe(2);
    expect(calls.readShipProgress).toBeGreaterThanOrEqual(2);
    await reader.cancel();

    const futureCursor = await context.app.request(
      `/api/runs/${run.id}/events`,
      { headers: { "last-event-id": "999999" } },
    );
    const futureReader = futureCursor.body!.getReader();
    const firstReplay = await futureReader.read();
    expect(firstReplay.value).toBeDefined();
    expect(eventSeqs(firstReplay.value!)[0]).toBe(1);
    await futureReader.cancel();
  }, 15_000);

  it("replays an in-progress durable run after restart without repeating launch or sends", async () => {
    const first = await setup();
    const { run } = await createIssue(first.app);
    await waitForRun(first.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    const before = fakeCallCounts(first);
    const closing = first.close();
    expect(first.close()).toBe(closing);
    expect((await first.app.request("/api/projects")).status).toBe(503);
    await closing;

    const second = await createServer({
      dbPath: first.dbPath,
      runtimeMode: "fake",
    });
    contexts.push(second);
    await waitForRun(second.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect(fakeCallCounts(second)).toEqual(before);
    expect(
      (await postApproval(second.app, run.id, "approve-outline", "approve"))
        .status,
    ).toBe(200);
    await waitForRun(second.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" && event.actionId === "approve-spec",
      ),
    );
  });

  it("rejects invalid bodies, remote origins, unknown routes, and stops an awaited run", async () => {
    const context = await setup();
    expect(
      (
        await context.app.request("/api/issues", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            title: "",
            body: "",
            projectId: "fake-project",
            extra: true,
          }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await context.app.request("/api/issues", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: "https://attacker.example",
          },
          body: JSON.stringify({
            title: "Issue",
            body: "",
            projectId: "fake-project",
          }),
        })
      ).status,
    ).toBe(403);
    expect((await context.app.request("/missing")).status).toBe(404);

    const { run } = await createIssue(context.app);
    await waitForRun(context.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect(
      (
        await context.app.request(`/api/runs/${run.id}/stop`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(200);
    const stopped = await waitForRun(
      context.app,
      run.id,
      (_events, status) => status === "stopped",
    );
    expect(stopped.events.at(-1)?.type).toBe("run.stopped");
  });

  it("uses the fake bad-turn fixture to surface malformed petals replies as failed runs", async () => {
    const context = await setup({ badTurn: true });
    const { run } = await createIssue(context.app);
    const state = await waitForRun(
      context.app,
      run.id,
      (_events, status) => status === "failed",
    );
    expect(state.events.some((event) => event.type === "action.failed")).toBe(
      true,
    );
  });

  it("keeps fake thread and delivery receipts available for reconciliation after restart", async () => {
    const first = await setup();
    const launched = await first.runtime.launchRun({
      projectId: "fake-project",
      branch: "feat/petals-recovery",
      prompt: "initial prompt",
      deliveryKey: "launch-recovery",
      modelSelection: {
        instanceId: "fake-claude-instance",
        model: "claude-opus-5-5",
      },
    });
    const sent = await first.runtime.send(
      launched.threadId,
      "follow-up",
      "delivery-recovery",
    );
    expect(
      await first.runtime.reconcileSend(launched.threadId, "delivery-recovery"),
    ).toEqual({
      status: "found",
      receipt: sent,
    });
    const before = fakeCallCounts(first);
    await first.close();

    const second = await createServer({
      dbPath: first.dbPath,
      runtimeMode: "fake",
    });
    contexts.push(second);
    const recovered = await second.runtime.findThreadByBranch(
      "fake-project",
      "feat/petals-recovery",
    );
    expect(recovered.status).toBe("found");
    if (recovered.status !== "found")
      throw new Error("Expected recovered fake thread.");
    expect(
      await second.runtime.reconcileSend(
        recovered.threadId,
        "delivery-recovery",
      ),
    ).toEqual({
      status: "found",
      receipt: sent,
    });
    expect(
      await second.runtime.send(
        recovered.threadId,
        "follow-up",
        "delivery-recovery",
      ),
    ).toEqual(sent);
    expect(fakeCallCounts(second).send).toBe(before.send);
  });

  it("exports a loopback HTTP server lifecycle for process-level callers", async () => {
    const directory = await mkdtemp(join(tmpdir(), "petals-http-"));
    directories.push(directory);
    const server = await startServer({
      dbPath: join(directory, "petals.sqlite"),
      runtimeMode: "fake",
      port: 0,
    });
    const address = server.httpServer.address();
    if (!address || typeof address === "string")
      throw new Error("Expected a TCP listener.");
    try {
      const response = await fetch(
        `http://127.0.0.1:${address.port}/api/projects`,
      );
      expect(response.status).toBe(200);
      expect((await response.json()).projects).toHaveLength(1);
    } finally {
      const closing = server.close();
      expect(server.close()).toBe(closing);
      await closing;
    }
  });

  it("detaches a paused accepted spec send, then resumes the same receipt after restart", async () => {
    const paused = deferred<void>();
    const reachedWait = deferred<string>();
    const first = await setup({
      beforeWait: async (deliveryKey) => {
        if (!deliveryKey.includes(":spec:")) return;
        reachedWait.resolve(deliveryKey);
        await paused.promise;
      },
    });
    const { run } = await createIssue(first.app);
    const deliveryKey = await reachedWait.promise;
    const beforeClose = await waitForRun(first.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "spec-turn" &&
          (event as { idempotencyKey?: string }).idempotencyKey?.startsWith(
            "@receipt:",
          ),
      ),
    );
    const initialThreadId = beforeClose.run.threadId;
    expect(initialThreadId).toBeTruthy();
    expect(deliveryKey).toContain(":spec:");
    const initialCalls = fakeCallCounts(first);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    await first.close();
    paused.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toEqual([]);

    const closedDb = new BetterSqlite3(first.dbPath, { readonly: true });
    const persisted = closedDb
      .prepare("SELECT payload FROM run_events WHERE run_id = ? ORDER BY seq")
      .all(run.id) as Array<{ payload: string }>;
    const persistedEvents = persisted.map(
      (row) =>
        JSON.parse(row.payload) as {
          type: string;
          actionId?: string;
        },
    );
    expect(
      persistedEvents.some(
        (event) =>
          event.type === "action.succeeded" && event.actionId === "spec-turn",
      ),
    ).toBe(false);
    closedDb.close();

    const second = await createServer({
      dbPath: first.dbPath,
      runtimeMode: "fake",
    });
    contexts.push(second);
    const resumed = await waitForRun(second.app, run.id, (events) =>
      events.some(
        (event) =>
          event.type === "action.started" &&
          event.actionId === "approve-outline",
      ),
    );
    expect(resumed.run.threadId).toBe(initialThreadId);
    expect(fakeCallCounts(second).launchRun).toBe(initialCalls.launchRun);
    expect(fakeCallCounts(second).send).toBe(initialCalls.send);
  });

  it("drains blocked HTTP handlers before closing storage and fences racing mutations", async () => {
    const directory = await mkdtemp(join(tmpdir(), "petals-drain-"));
    directories.push(directory);
    const gates = [deferred<void>(), deferred<void>()];
    const started = [deferred<void>(), deferred<void>()];
    let activeCalls = 0;
    let completedCalls = 0;
    let callIndex = 0;
    const server = await startServer({
      dbPath: join(directory, "petals.sqlite"),
      runtimeMode: "fake",
      port: 0,
      fakeBeforeListProjects: async () => {
        const index = callIndex++;
        activeCalls++;
        started[index]!.resolve();
        try {
          await gates[index]!.promise;
        } finally {
          activeCalls--;
          completedCalls++;
        }
      },
    });
    contexts.push(server);
    const address = server.httpServer.address();
    if (!address || typeof address === "string")
      throw new Error("Expected a TCP listener.");
    const origin = `http://127.0.0.1:${address.port}`;
    const readRequest = fetch(`${origin}/api/projects`).catch(() => null);
    const mutationRequest = fetch(`${origin}/api/issues`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Do not start during shutdown",
        body: "This handler is held at project lookup.",
        projectId: "fake-project",
      }),
    }).catch(() => null);
    await Promise.all(started.map((item) => item.promise));

    let closed = false;
    const closePromise = server.close();
    const closing = closePromise.then(() => {
      closed = true;
    });
    expect(server.close()).toBe(closePromise);
    expect((await server.app.request("/api/projects")).status).toBe(503);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(closed).toBe(false);
    expect(activeCalls).toBe(2);

    gates.forEach((gate) => gate.resolve());
    await Promise.all([readRequest, mutationRequest, closing]);
    expect(activeCalls).toBe(0);
    expect(completedCalls).toBe(2);

    const database = new BetterSqlite3(join(directory, "petals.sqlite"), {
      readonly: true,
    });
    expect(
      (
        database.prepare("SELECT count(*) AS count FROM run_events").get() as {
          count: number;
        }
      ).count,
    ).toBe(0);
    database.close();
  });

  it("bounds a stuck request drain and fences its continuation before it resumes", async () => {
    const directory = await mkdtemp(join(tmpdir(), "petals-fence-"));
    directories.push(directory);
    const gate = deferred<void>();
    const reached = deferred<void>();
    const context = await createServer({
      dbPath: join(directory, "petals.sqlite"),
      runtimeMode: "fake",
      fakeBeforeListProjects: async () => {
        reached.resolve();
        await gate.promise;
      },
    });
    contexts.push(context);
    let finished = false;
    const request = Promise.resolve(context.app.request("/api/projects")).then(
      (response) => {
        finished = true;
        return response;
      },
    );
    await reached.promise;
    const startedAt = Date.now();
    await context.close();
    expect(Date.now() - startedAt).toBeLessThan(2_500);
    expect(finished).toBe(false);

    gate.resolve();
    expect((await request).status).toBe(503);
    const database = new BetterSqlite3(join(directory, "petals.sqlite"), {
      readonly: true,
    });
    expect(
      (
        database.prepare("SELECT count(*) AS count FROM run_events").get() as {
          count: number;
        }
      ).count,
    ).toBe(0);
    database.close();
  });

  it("exits cleanly on SIGINT with a fake adapter wait holding a runtime handle", async () => {
    const directory = await mkdtemp(join(tmpdir(), "petals-signal-"));
    directories.push(directory);
    const dbPath = join(directory, "petals.sqlite");
    const port = await reservePort();
    const serverDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: serverDir,
      env: {
        ...process.env,
        PETALS_RUNTIME: "fake",
        PETALS_DB: dbPath,
        PETALS_FAKE_PAUSE_AFTER_RECEIPT: "1",
        PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    try {
      const response = await waitForHttp(
        child,
        `http://127.0.0.1:${port}/api/projects`,
      );
      expect(response.status).toBe(200);
      const created = await fetch(`http://127.0.0.1:${port}/api/issues`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          title: "Pause before spec completes",
          body: "Exercise detached shutdown.",
          projectId: "fake-project",
        }),
      });
      expect(created.status).toBe(201);
      const { run } = (await created.json()) as { run: { id: string } };
      const readonlyDb = new BetterSqlite3(dbPath, { readonly: true });
      await poll(() => {
        const { count } = readonlyDb
          .prepare(
            "SELECT count(*) AS count FROM fake_calls WHERE method = 'waitForTurn' AND delivery_key LIKE '%:spec:%'",
          )
          .get() as { count: number };
        return count > 0;
      });
      const rows = readonlyDb
        .prepare("SELECT payload FROM run_events WHERE run_id = ? ORDER BY seq")
        .all(run.id) as Array<{ payload: string }>;
      const events = rows.map(
        (row) =>
          JSON.parse(row.payload) as {
            type: string;
            actionId?: string;
            idempotencyKey?: string;
          },
      );
      expect(
        events.some(
          (event) =>
            event.type === "action.started" &&
            event.actionId === "spec-turn" &&
            event.idempotencyKey?.startsWith("@receipt:"),
        ),
      ).toBe(true);
      readonlyDb.close();

      const exit = waitForExit(child, 5_000);
      expect(child.kill("SIGINT")).toBe(true);
      const result = await exit;
      expect(result).toEqual({ code: 0, signal: null });
      expect(stderr).not.toMatch(
        /UnhandledPromiseRejection|Unhandled 'error' event/,
      );

      const finalDb = new BetterSqlite3(dbPath, { readonly: true });
      const finalRows = finalDb
        .prepare("SELECT payload FROM run_events WHERE run_id = ? ORDER BY seq")
        .all(run.id) as Array<{ payload: string }>;
      const finalEvents = finalRows.map(
        (row) => JSON.parse(row.payload) as { type: string },
      );
      expect(finalEvents.at(-1)?.type).not.toMatch(
        /^run\.(succeeded|failed|stopped)$/,
      );
      finalDb.close();
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
    }
  });
});

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function reservePort() {
  const listener = createNetServer();
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const address = listener.address();
  if (!address || typeof address === "string")
    throw new Error("No TCP address was assigned.");
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    listener.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}

async function waitForHttp(child: ChildProcess, url: string) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (child.exitCode !== null)
      throw new Error(`Server exited with ${child.exitCode}.`);
    try {
      const response = await fetch(url);
      await response.arrayBuffer();
      return response;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  throw new Error("Server did not start listening.");
}

function waitForExit(child: ChildProcess, timeoutMs: number) {
  return new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Server process did not exit after SIGINT.")),
        timeoutMs,
      );
      child.once("exit", (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    },
  );
}

async function poll(check: () => boolean) {
  for (let attempt = 0; attempt < 500; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out polling the fake runtime call log.");
}

function fakeCallCounts(context: Awaited<ReturnType<typeof createServer>>) {
  return Object.fromEntries(
    context.store.db
      .select({ method: fakeCalls.method, count: sql<number>`count(*)` })
      .from(fakeCalls)
      .groupBy(fakeCalls.method)
      .all()
      .map(({ method, count }) => [method, count]),
  );
}
