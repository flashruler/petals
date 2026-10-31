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
  it("creates a run, approves both flow gates, and finishes with pipeline events", async () => {
    const directory = await mkdtemp(resolve(tmpdir(), "petals-e2e-"));
    tempDirectories.push(directory);
    const child = spawn(process.execPath, ["--import", "tsx", "src/main.ts"], {
      cwd: serverDir,
      env: {
        ...process.env,
        PETALS_RUNTIME: "fake",
        PETALS_DB: resolve(directory, "petals.sqlite"),
        PORT: "0",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    serverProcesses.push(child);
    let output = "";
    child.stdout?.on("data", (chunk) => (output += chunk.toString()));
    child.stderr?.on("data", (chunk) => (output += chunk.toString()));
    const origin = await waitForOrigin(child, () => output);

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

    await waitForAction(origin, run.id, "approve-outline");
    await postApproval(origin, run.id, "approve-outline");
    await waitForAction(origin, run.id, "approve-spec");
    await postApproval(origin, run.id, "approve-spec");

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

async function waitForAction(origin, runId, actionId) {
  await waitForRun(origin, runId, (state) =>
    state.events.some(
      (event) => event.type === "action.started" && event.actionId === actionId,
    ),
  );
}

async function waitForRun(origin, runId, predicate) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${origin}/api/runs/${runId}`);
    if (!response.ok) throw new Error(`GET run failed (${response.status}).`);
    const state = await response.json();
    if (predicate(state)) return state;
    if (state.run.status === "failed")
      throw new Error("Run failed before the expected events appeared.");
    await delay(25);
  }
  throw new Error("Timed out waiting for run events.");
}

async function postApproval(origin, runId, actionId) {
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    const response = await fetch(
      `${origin}/api/runs/${runId}/approvals/${actionId}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve", comment: "Approved." }),
      },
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
