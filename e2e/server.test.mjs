import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const serverProcesses = [];
const tempDirectories = [];
const serverDir = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../apps/server",
);

afterEach(async () => {
  for (const child of serverProcesses.splice(0)) await stopServer(child);
  for (const directory of tempDirectories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

describe("HTTP end-to-end", () => {
  it("recovers from a rejected review document and preserves approval revisions", async () => {
    const directory = await mkdtemp(resolve(tmpdir(), "petals-e2e-"));
    tempDirectories.push(directory);
    let server = await startFakeServer(directory);
    let origin = server.origin;

    const projects = await fetch(`${origin}/api/projects`);
    expect(projects.status).toBe(200);
    expect((await projects.json()).projects).toEqual([
      {
        id: "fake-project",
        name: "Petals fake project",
        path: "/fake/project",
      },
    ]);

    const created = await fetch(`${origin}/api/issues`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Add a helper",
        body: "Implement a small helper.",
        projectId: "fake-project",
      }),
    });
    expect(created.status).toBe(201);
    const { run } = await created.json();

    let review = await waitForReviewDocuments(origin, run.id, (state) =>
      state.pendingApproval?.actionId === "approve-outline" &&
      state.documents.length === 1,
    );
    const outline = review.documents[0];
    expect(outline).toMatchObject({
      runId: run.id,
      stageId: "spec",
      actionId: "spec-turn",
      title: "Review Documents Outline",
      revision: 1,
    });
    expect(outline.sourceOutputId).toMatch(/^t3:/);
    expect(review.pendingApproval).toMatchObject({
      documentRequired: true,
      document: {
        documentId: outline.documentId,
        revision: outline.revision,
      },
    });
    const outlineContent = await getReviewDocument(origin, run.id, outline.documentId);
    expect(outlineContent.document.markdown).toContain(
      "# Review Documents Outline",
    );

    const initial = await getRun(origin, run.id);
    expect(
      initial.events.some(
        (event) =>
          event.type === "review.document.captured" && event.stageId === "study",
      ),
    ).toBe(false);
    expect(
      initial.events.some(
        (event) =>
          event.type === "action.succeeded" &&
          event.stageId === "study" &&
          event.summary === "Study is complete.",
      ),
    ).toBe(true);

    await postApproval(origin, run.id, "approve-outline", "approve", "Approved.", {
      runId: review.pendingApproval.document.runId,
      stageId: review.pendingApproval.document.stageId,
      actionId: review.pendingApproval.document.actionId,
      documentId: review.pendingApproval.document.documentId,
      revision: review.pendingApproval.document.revision,
    });
    review = await waitForReviewDocuments(origin, run.id, (state) =>
      state.pendingApproval?.actionId === "approve-spec" &&
      state.documents.length === 2,
    );
    const firstSpec = review.documents[1];
    expect(firstSpec).toMatchObject({
      title: "Review Documents Spec",
      revision: 2,
      stageId: "spec",
      actionId: "spec-turn",
    });
    const staleToken = { ...review.pendingApproval.document };
    const specContent = await getReviewDocument(
      origin,
      run.id,
      firstSpec.documentId,
    );
    expect(specContent.document.markdown).toContain("# Review Documents Spec");

    const rejected = await submitDecision(
      origin,
      run.id,
      "approve-spec",
      "changes_requested",
      "[fixture: oversized-review]",
    );
    expect(rejected.status).toBe(200);
    review = await waitForReviewDocuments(origin, run.id, (state) =>
      state.pendingApproval?.actionId === "approve-spec" &&
      state.pendingApproval.documentRequired &&
      state.pendingApproval.unavailableReason === "rejected",
    );
    expect(review.documents).toHaveLength(2);
    let state = await getRun(origin, run.id);
    const rejectedEvents = state.events.filter(
      (event) => event.type === "review.document.rejected",
    );
    expect(rejectedEvents).toHaveLength(1);
    expect(rejectedEvents[0]).toMatchObject({
      reason: "too_large",
      stageId: "spec",
      actionId: "spec-turn",
    });

    const beforeRejectedStaleApproval = state;
    const staleRejected = await submitDecision(
      origin,
      run.id,
      "approve-spec",
      "approve",
      "Attempting to approve the older spec while the current output is unavailable.",
      staleToken,
    );
    expect(staleRejected.status).toBe(409);
    expect(await staleRejected.json()).toMatchObject({
      error: expect.stringContaining("Refresh and review"),
    });
    state = await getRun(origin, run.id);
    expect(state.events).toEqual(beforeRejectedStaleApproval.events);
    expect(
      (await getReviewDocuments(origin, run.id)).pendingApproval,
    ).toMatchObject({ unavailableReason: "rejected", documentRequired: true });

    const recovery = await submitDecision(
      origin,
      run.id,
      "approve-spec",
      "changes_requested",
      "Please recover with a complete spec revision.",
    );
    expect(recovery.status).toBe(200);
    review = await waitForReviewDocuments(origin, run.id, (state) =>
      state.pendingApproval?.actionId === "approve-spec" &&
      state.documents.length === 3 &&
      state.pendingApproval.document?.documentId !== staleToken.documentId,
    );
    const currentDocument = review.documents[2];
    const currentToken = { ...review.pendingApproval.document };
    expect(currentDocument).toMatchObject({
      title: "Review Documents Spec Revision",
      revision: 3,
      stageId: "spec",
      actionId: "spec-turn",
    });
    const revisedContent = await getReviewDocument(
      origin,
      run.id,
      currentDocument.documentId,
    );
    expect(revisedContent.document.markdown).toContain("Requirement 12");
    expect(revisedContent.document.markdown).toContain(
      "<script>window.compromised = true</script>",
    );
    expect(revisedContent.document.markdown).toContain(
      "[Unsafe example](javascript:alert(1))",
    );

    // Restart against the same isolated SQLite file while the revision is pending.
    server = await restartFakeServer(server.child, directory);
    origin = server.origin;
    review = await waitForReviewDocuments(origin, run.id, (state) =>
      state.documents.length === 3 &&
      state.pendingApproval?.document?.documentId === currentDocument.documentId,
    );
    expect(
      (await getReviewDocument(origin, run.id, currentDocument.documentId))
        .document.markdown,
    ).toBe(revisedContent.document.markdown);

    const beforeStaleApproval = await getRun(origin, run.id);
    const stale = await submitDecision(
      origin,
      run.id,
      "approve-spec",
      "approve",
      "Attempting to approve the earlier spec.",
      staleToken,
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      error: expect.stringContaining("Refresh and review"),
    });
    const afterStaleApproval = await getRun(origin, run.id);
    expect(afterStaleApproval.events).toEqual(beforeStaleApproval.events);
    expect(afterStaleApproval.run.status).toBe("running");
    expect(
      (await getReviewDocuments(origin, run.id)).pendingApproval.document,
    ).toEqual(currentToken);

    await postApproval(
      origin,
      run.id,
      "approve-spec",
      "approve",
      "Approved current spec.",
      currentToken,
    );
    const result = await waitForRun(origin, run.id, (state) =>
      state.events.some((event) => event.type === "run.succeeded"),
    );
    const pipeline = result.events.find(
      (event) => event.type === "run.created",
    )?.pipeline;
    expect(pipeline?.stages.map((stage) => stage.id)).toEqual([
      "source",
      "study",
      "spec",
      "ship",
    ]);
    const actionsByStage = new Map(
      pipeline?.stages.map((stage) => [
        stage.id,
        new Set(stage.actions.map((action) => action.id)),
      ]),
    );
    for (const event of result.events) {
      if ("stageId" in event) {
        expect(actionsByStage.has(event.stageId)).toBe(true);
        if ("actionId" in event)
          expect(actionsByStage.get(event.stageId)?.has(event.actionId)).toBe(
            true,
          );
      }
    }
    expect(
      result.events
        .filter((event) => event.type === "review.document.captured")
        .map((event) => event.revision),
    ).toEqual([1, 2, 3]);
    expect(
      result.events
        .filter((event) => event.type === "approval.changes_requested")
        .map((event) => event.actionId),
    ).toEqual(["approve-spec", "approve-spec"]);
    expect(
      result.events.filter((event) => event.type === "review.document.rejected"),
    ).toHaveLength(1);
    expect(
      result.events
        .filter((event) => event.type === "approval.approved")
        .map((event) => event.actionId),
    ).toEqual(["approve-outline", "approve-spec"]);
    expect(
      result.events
        .filter((event) => event.type === "stage.succeeded")
        .map((event) => event.stageId),
    ).toEqual(pipeline.stages.map((stage) => stage.id));
    expect(result.events.at(-1)?.type).toBe("run.succeeded");
    expect(result.run.status).toBe("succeeded");
  });
});

async function startFakeServer(directory) {
  const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
    cwd: serverDir,
    env: {
      ...process.env,
      PETALS_RUNTIME: "fake",
      PETALS_FAKE_REVIEW_DOCUMENTS: "1",
      PETALS_DB: resolve(directory, "petals.sqlite"),
      PORT: "0",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProcesses.push(child);
  let output = "";
  child.stdout?.on("data", (chunk) => (output += chunk.toString()));
  child.stderr?.on("data", (chunk) => (output += chunk.toString()));
  return { child, origin: await waitForOrigin(child, () => output) };
}

async function restartFakeServer(child, directory) {
  const index = serverProcesses.indexOf(child);
  if (index >= 0) serverProcesses.splice(index, 1);
  await stopServer(child);
  return startFakeServer(directory);
}

async function waitForOrigin(child, output) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const port = /Petals API listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(
      output(),
    )?.[1];
    if (port) return `http://127.0.0.1:${port}`;
    if (child.exitCode !== null)
      throw new Error(`Server exited before listening. Output:\n${output()}`);
    await delay(25);
  }
  throw new Error(`Server did not start in time. Output:\n${output()}`);
}

async function waitForRun(origin, runId, predicate) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const state = await getRun(origin, runId);
    if (predicate(state)) return state;
    if (state.run.status === "failed")
      throw new Error("Run failed before the expected events appeared.");
    await delay(25);
  }
  throw new Error("Timed out waiting for run events.");
}

async function waitForReviewDocuments(origin, runId, predicate) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const state = await getReviewDocuments(origin, runId);
    if (predicate(state)) return state;
    const run = await getRun(origin, runId);
    if (run.run.status === "failed")
      throw new Error("Run failed before the expected review document appeared.");
    await delay(25);
  }
  throw new Error("Timed out waiting for review documents.");
}

async function getRun(origin, runId) {
  const response = await fetch(`${origin}/api/runs/${runId}`);
  if (!response.ok) throw new Error(`GET run failed (${response.status}).`);
  return response.json();
}

async function getReviewDocuments(origin, runId) {
  const response = await fetch(`${origin}/api/runs/${runId}/review-documents`);
  if (!response.ok)
    throw new Error(`GET review documents failed (${response.status}).`);
  return response.json();
}

async function getReviewDocument(origin, runId, documentId) {
  const response = await fetch(
    `${origin}/api/runs/${runId}/review-documents/${encodeURIComponent(documentId)}`,
  );
  if (!response.ok)
    throw new Error(`GET review document failed (${response.status}).`);
  return response.json();
}

async function postApproval(
  origin,
  runId,
  actionId,
  decision,
  comment,
  reviewedDocument,
) {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const response = await submitDecision(
      origin,
      runId,
      actionId,
      decision,
      comment,
      reviewedDocument,
    );
    if (response.status !== 409) {
      if (!response.ok)
        throw new Error(`Approval failed (${response.status}).`);
      return;
    }
    await delay(10);
  }
  throw new Error(`Approval ${actionId} was not accepted.`);
}

async function submitDecision(
  origin,
  runId,
  actionId,
  decision,
  comment,
  reviewedDocument,
) {
  return fetch(`${origin}/api/runs/${runId}/approvals/${actionId}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision, comment, ...(reviewedDocument ? { reviewedDocument } : {}) }),
  });
}

async function stopServer(child) {
  if (child.exitCode !== null || child.killed) return;
  const exited = new Promise((resolveExit) =>
    child.once("exit", () => resolveExit()),
  );
  const killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  child.kill("SIGINT");
  await exited;
  clearTimeout(killTimer);
}

function delay(milliseconds) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));
}
