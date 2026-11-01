import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { RunEvent } from "@petals/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { project } from "@petals/engine/project";
import { api } from "../src/api";
import { RunDetails, RunView } from "../src/ui/RunView";
import { RunsList } from "../src/ui/RunsList";
import {
  approvalEvents,
  event,
  responseRun,
  shipModelEvents,
  stoppedShipEvents,
  taskEvents,
} from "./fixtures";

class MockEventSource {
  static instances: MockEventSource[] = [];
  listeners = new Map<string, EventListener>();
  closed = false;
  onerror: ((event: Event) => void) | null = null;
  constructor(_url: string) {
    MockEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: EventListener) {
    this.listeners.set(type, listener);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
  close() {
    this.closed = true;
  }
  send(value: unknown) {
    this.listeners.get("message")?.({
      data: JSON.stringify(value),
    } as MessageEvent);
  }
}

function jsonResponse(value: unknown, ok = true) {
  return {
    ok,
    status: ok ? 200 : 500,
    json: async () => value,
    text: async () => "server unavailable",
  } as Response;
}

function errorResponse(status: number, error: string) {
  return {
    ok: false,
    status,
    json: async () => ({ error }),
    text: async () => JSON.stringify({ error }),
  } as Response;
}

function reviewDocument(
  documentId: string,
  revision: number,
  markdown: string,
  title = `Revision ${revision}`,
) {
  return {
    runId: "run-1",
    stageId: "spec",
    actionId: "spec-turn",
    documentId,
    revision,
    sourceOutputId: `t3:run-1:${documentId}`,
    title,
    markdown,
  };
}

function reviewDocumentsResponse(
  documents: ReturnType<typeof reviewDocument>[],
  pendingDocument: ReturnType<typeof reviewDocument> | undefined,
  documentRequired = Boolean(pendingDocument),
  unavailableReason?: "missing" | "rejected",
) {
  return {
    documents: documents.map(({ markdown: _markdown, ...metadata }) => metadata),
    pendingApproval: {
      stageId: "spec",
      actionId: "approve-outline",
      documentRequired,
      ...(pendingDocument
        ? {
            document: {
              runId: pendingDocument.runId,
              stageId: pendingDocument.stageId,
              actionId: pendingDocument.actionId,
              documentId: pendingDocument.documentId,
              revision: pendingDocument.revision,
            },
          }
        : {}),
      ...(unavailableReason ? { unavailableReason } : {}),
    },
  };
}

function reviewDocumentResponse(document: ReturnType<typeof reviewDocument>) {
  const { markdown, ...metadata } = document;
  return { document: { ...metadata, markdown } };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function responseForRun(runId: string, title: string, projectId: string) {
  const events: RunEvent[] = approvalEvents.map((item): RunEvent => {
    if (item.type === "run.created") {
      return {
        ...item,
        runId,
        issue: {
          ...item.issue,
          id: "issue-" + runId,
          title,
          projectId,
        },
      };
    }
    return {
      ...item,
      runId,
      ...(item.type === "action.started"
        ? {
            idempotencyKey: item.idempotencyKey.replace(/^run-1:/, `${runId}:`),
          }
        : {}),
    };
  });
  const created = events[0]!;
  if (created.type !== "run.created")
    throw new Error("Missing run-created fixture");
  return {
    run: {
      ...responseRun().run,
      id: runId,
      issueId: created.issue.id,
    },
    issue: created.issue,
    pipeline: created.pipeline,
    events,
  };
}

beforeEach(() => {
  MockEventSource.instances = [];
  vi.stubGlobal("EventSource", MockEventSource);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("RunView", () => {
  it("offers Add passes for an exhausted task on a succeeded run", () => {
    const events = shipModelEvents.map((item) =>
      item.type === "ship.task_progress"
        ? event("ship.task_progress", item.seq, {
            stageId: item.stageId,
            actionId: item.actionId,
            tasks: [{ task: 6, pass: 3, budget: 3, status: "exhausted" }],
          })
        : item,
    );
    const projection = project(events)!;
    expect(projection.run.status).toBe("succeeded");
    render(
      <RunDetails
        projection={projection}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    const taskRow = screen.getByText("Task 6").closest("div");
    expect(taskRow).not.toBeNull();
    expect(
      within(taskRow!).getByRole("button", { name: "Add passes" }),
    ).toBeTruthy();
  });

  it("shows the task budget and grants the selected number of passes", async () => {
    const events = shipModelEvents.map((item) =>
      item.type === "ship.task_progress"
        ? event("ship.task_progress", item.seq, {
            stageId: item.stageId,
            actionId: item.actionId,
            tasks: [{ task: 6, pass: 3, budget: 5, status: "exhausted" }],
          })
        : item,
    );
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ run: responseRun().run }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <RunDetails
        projection={project(events)!}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
        onGrantPasses={(task, passes) => void api.grantPasses("run/1", task, passes)}
      />,
    );
    const taskRow = screen.getByText("Task 6").closest("div")!;
    expect(within(taskRow).getByText("pass 3 of 5")).toBeTruthy();
    const input = within(taskRow).getByLabelText("Extra passes for Task 6");
    expect((input as HTMLInputElement).value).toBe("1");
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.click(within(taskRow).getByRole("button", { name: "Add passes" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/runs/run%2F1/tasks/6/passes");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ passes: 2 });
  });

  it("does not offer pass grants for running runs or accepted tasks", () => {
    const exhaustedEvents = shipModelEvents.map((item) =>
      item.type === "ship.task_progress"
        ? event("ship.task_progress", item.seq, {
            stageId: item.stageId,
            actionId: item.actionId,
            tasks: [{ task: 6, pass: 3, budget: 3, status: "exhausted" }],
          })
        : item,
    );
    const running = project(exhaustedEvents.filter((item) => item.type !== "run.succeeded"))!;
    const accepted = project(exhaustedEvents.map((item) =>
      item.type === "ship.task_progress"
        ? event("ship.task_progress", item.seq, {
            stageId: item.stageId,
            actionId: item.actionId,
            tasks: [{ task: 6, pass: 3, budget: 3, status: "accepted" }],
          })
        : item,
    ))!;
    for (const projection of [running, accepted]) {
      const { unmount } = render(
        <RunDetails
          projection={projection}
          comment=""
          setComment={() => undefined}
          submitting={false}
          actionError=""
          liveError=""
          onApproval={() => undefined}
          onStop={() => undefined}
        />,
      );
      expect(screen.queryByRole("button", { name: "Add passes" })).toBeNull();
      unmount();
    }
  });

  it("projects stage state, the T3 handoff, and ship task progress from fixture events", () => {
    const projection = project(taskEvents)!;
    render(
      <RunDetails
        projection={projection}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    expect(
      screen.getByRole("region", { name: "Source: succeeded" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Study: succeeded" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Spec: succeeded" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("region", { name: "Ship: needs you" }),
    ).toBeTruthy();
    expect(screen.getByText("Needs you in T3")).toBeTruthy();
    expect(screen.getAllByText("A T3 request needs a response.")).toHaveLength(
      2,
    );
    expect(
      screen.getByText("Ship model · ship · Provider instance: codex-instance"),
    ).toBeTruthy();
    expect(screen.getByText("Task 7")).toBeTruthy();
    expect(screen.getByText("pass 1 of 3")).toBeTruthy();
    expect(screen.getAllByText("in progress").length).toBeGreaterThan(0);
    expect(screen.getByText("accepted")).toBeTruthy();
    expect(
      screen
        .getAllByRole("link", { name: /View in T3/ })[0]
        ?.getAttribute("href"),
    ).toBe("t3-thread://v1/thread-1");
  });

  it("shows recorded ship and return model changes, then clears the completed T3 warning", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:00:40.000Z"));
    render(
      <RunDetails
        projection={project(shipModelEvents)!}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    const ship = screen.getByText("Ship plan").closest("article")!;
    expect(within(ship).getByText("succeeded")).toBeTruthy();
    const duration = within(ship).getByText("Duration · 9s");
    expect(
      within(ship).getByText(
        "Ship model · ship · Provider instance: codex-instance",
      ),
    ).toBeTruthy();
    expect(
      within(ship).getByText(
        "Return model · return · Provider instance: claude-instance",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Needs you in T3")).toBeNull();
    expect(screen.queryByText("A T3 request needs a response.")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    act(() => vi.advanceTimersByTime(60_000));
    expect(within(ship).getByText("Duration · 9s")).toBe(duration);
  });

  it("suppresses a T3 warning when a later stage-succeeded event completes the action", () => {
    const projection = project([
      ...taskEvents,
      event("stage.succeeded", 26, { stageId: "ship" }),
    ])!;
    render(
      <RunDetails
        projection={projection}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    const ship = screen.getByText("Ship plan").closest("article")!;
    expect(within(ship).getByText("succeeded")).toBeTruthy();
    expect(within(ship).getByText("Duration · 7s")).toBeTruthy();
    expect(
      within(ship).queryByText("A T3 request needs a response."),
    ).toBeNull();
    expect(screen.queryByText("Needs you in T3")).toBeNull();
  });

  it("clears the old T3 reason when a waiting action starts again", () => {
    const projection = project([
      ...taskEvents,
      event("action.started", 26, {
        stageId: "ship",
        actionId: "ship-relay",
        idempotencyKey: "run-1:ship:ship-relay:configure-return",
      }),
    ])!;
    render(
      <RunDetails
        projection={projection}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    const ship = screen.getByText("Ship plan").closest("article")!;
    expect(within(ship).getAllByText("in progress")).toHaveLength(2);
    expect(
      within(ship).queryByText("A T3 request needs a response."),
    ).toBeNull();
    expect(screen.queryByText("Needs you in T3")).toBeNull();
  });

  it("marks an approved gate succeeded and freezes its duration at the successful terminal event", () => {
    const events = [
      ...approvalEvents,
      event("approval.approved", 13, {
        stageId: "spec",
        actionId: "approve-outline",
        comment: "Looks good",
      }),
      event("action.started", 14, {
        stageId: "spec",
        actionId: "spec-turn",
        idempotencyKey: "run-1:spec:spec-turn:turn-2",
      }),
      event("action.succeeded", 15, {
        stageId: "spec",
        actionId: "spec-turn",
        summary: "Spec complete.",
      }),
      event("action.succeeded", 16, {
        stageId: "spec",
        actionId: "approve-outline",
        summary: "Approved.",
      }),
      event("stage.succeeded", 17, { stageId: "spec" }),
      event("run.succeeded", 18),
    ];
    const projection = project(events)!;
    const props = {
      projection,
      comment: "",
      setComment: () => undefined,
      submitting: false,
      actionError: "",
      liveError: "",
      onApproval: () => undefined,
      onStop: () => undefined,
    };
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:01:00.000Z"));
    render(<RunDetails {...props} />);
    const spec = screen
      .getAllByRole("region")
      .find((region) => region.getAttribute("aria-label")?.startsWith("Spec:"))!;
    const approval = within(spec).getByText("Approve outline").closest("article")!;
    expect(within(approval).getByText("succeeded")).toBeTruthy();
    const duration = within(approval).getByText("Duration · 4s");
    expect(vi.getTimerCount()).toBe(0);

    act(() => vi.advanceTimersByTime(60_000));
    expect(within(approval).getByText("Duration · 4s")).toBe(duration);
  });

  it("lets a follow-up action failure supersede an earlier approval and freezes at the failure", () => {
    const events = [
      ...approvalEvents,
      event("approval.approved", 13, {
        stageId: "spec",
        actionId: "approve-outline",
        comment: "Looks good",
      }),
      event("action.started", 14, {
        stageId: "spec",
        actionId: "spec-turn",
        idempotencyKey: "run-1:spec:spec-turn:turn-2",
      }),
      event("action.failed", 15, {
        stageId: "spec",
        actionId: "approve-outline",
        reason: "Follow-up turn failed",
      }),
      event("run.failed", 16, { reason: "Follow-up turn failed" }),
    ];
    const projection = project(events)!;
    const props = {
      projection,
      comment: "",
      setComment: () => undefined,
      submitting: false,
      actionError: "",
      liveError: "",
      onApproval: () => undefined,
      onStop: () => undefined,
    };
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:01:00.000Z"));
    render(<RunDetails {...props} />);
    const spec = screen
      .getAllByRole("region")
      .find((region) => region.getAttribute("aria-label")?.startsWith("Spec:"))!;
    const approval = within(spec).getByText("Approve outline").closest("article")!;
    expect(within(approval).getByText("failed")).toBeTruthy();
    const duration = within(approval).getByText("Duration · 3s");
    expect(within(approval).getByText("Follow-up turn failed")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Done" })).getByText(
        "Flow failed",
      ),
    ).toBeTruthy();
    expect(vi.getTimerCount()).toBe(0);

    act(() => vi.advanceTimersByTime(60_000));
    expect(within(approval).getByText("Duration · 3s")).toBe(duration);
  });

  it("times the active approval rerun from its new attempt through its terminal event", () => {
    const events = [
      ...approvalEvents,
      event("approval.changes_requested", 13, {
        stageId: "spec",
        actionId: "approve-outline",
        comment: "Tighten this up",
      }),
      event("action.started", 14, {
        stageId: "spec",
        actionId: "spec-turn",
        idempotencyKey: "run-1:spec:spec-turn:turn-2",
      }),
      event("action.needs_input", 15, {
        stageId: "spec",
        actionId: "spec-turn",
        summary: "Updated draft is ready.",
        question: "Does this revision work?",
      }),
      event("action.started", 16, {
        stageId: "spec",
        actionId: "approve-outline",
        idempotencyKey: "run-1:spec:approve-outline:approval-2",
      }),
    ];
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:00:20.000Z"));
    const { rerender } = render(
      <RunDetails
        projection={project(events)!}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );

    const spec = screen
      .getAllByRole("region")
      .find((region) => region.getAttribute("aria-label")?.startsWith("Spec:"))!;
    const approval = within(spec).getByText("Approve outline").closest("article")!;
    expect(within(approval).getByText("in progress")).toBeTruthy();
    expect(within(approval).queryByText("succeeded")).toBeNull();
    expect(screen.getByText("Does this revision work?")).toBeTruthy();
    expect(within(approval).getByText("Duration · 4s")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(1);

    const completed = project([
      ...events,
      event("approval.approved", 17, {
        stageId: "spec",
        actionId: "approve-outline",
        comment: "Looks good now.",
      }),
      event("action.started", 18, {
        stageId: "spec",
        actionId: "spec-turn",
        idempotencyKey: "run-1:spec:spec-turn:turn-3",
      }),
      event("action.succeeded", 19, {
        stageId: "spec",
        actionId: "spec-turn",
        summary: "Spec complete.",
      }),
      event("action.succeeded", 20, {
        stageId: "spec",
        actionId: "approve-outline",
        summary: "Approved.",
      }),
      event("stage.succeeded", 21, { stageId: "spec" }),
      event("run.succeeded", 22),
    ])!;
    rerender(
      <RunDetails
        projection={completed}
        comment=""
        setComment={() => undefined}
        submitting={false}
        actionError=""
        liveError=""
        onApproval={() => undefined}
        onStop={() => undefined}
      />,
    );
    expect(within(approval).getByText("succeeded")).toBeTruthy();
    const finalDuration = within(approval).getByText("Duration · 4s");
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(60_000));
    expect(within(approval).getByText("Duration · 4s")).toBe(finalDuration);
  });

  it("updates active T3-wait time on clock ticks, then freezes at Stop and cleans up the clock", () => {
    const running = project(taskEvents)!;
    const props = {
      projection: running,
      comment: "",
      setComment: () => undefined,
      submitting: false,
      actionError: "",
      liveError: "",
      onApproval: () => undefined,
      onStop: () => undefined,
    };
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:00:30.000Z"));
    const { rerender, unmount } = render(<RunDetails {...props} />);
    const ship = screen.getByText("Ship plan").closest("article")!;
    expect(within(ship).getByText("needs user in t3")).toBeTruthy();
    expect(within(ship).getByText("Duration · 11s")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(1_000));
    expect(within(ship).getByText("Duration · 12s")).toBeTruthy();

    const stopped = project(stoppedShipEvents)!;
    rerender(<RunDetails {...props} projection={stopped} />);
    expect(within(ship).getByText("stopped")).toBeTruthy();
    const stoppedDuration = within(ship).getByText("Duration · 11s");
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByText("Needs you in T3")).toBeNull();
    act(() => vi.advanceTimersByTime(60_000));
    expect(within(ship).getByText("Duration · 11s")).toBe(stoppedDuration);
    rerender(<RunDetails {...props} projection={running} />);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("updates run age each minute without polling the API and cleans up on unmount", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T10:00:45.000Z"));
    const run = responseRun().run;
    const fetchMock = vi.fn(async () =>
      jsonResponse({
        runs: [
          { run, issueTitle: "Add a slugify helper", projectName: "Petals" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = render(<RunsList />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByText("just now")).toBeTruthy();
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByText("1m ago")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    {
      state: "running" as const,
      status: "Pending",
      label: "Flow in progress",
      spec: "Spec: needs you",
      actionStatus: "in progress",
    },
    {
      state: "failed" as const,
      status: "Failed",
      label: "Flow failed",
      spec: "Spec: failed",
      actionStatus: "failed",
    },
    {
      state: "stopped" as const,
      status: "Stopped",
      label: "Flow stopped",
      spec: "Spec: stopped",
      actionStatus: "stopped",
    },
  ])(
    "shows the honest Done and active-stage outcome for a $state run",
    ({ state, status, label, spec, actionStatus }) => {
      const events =
        state === "running"
          ? approvalEvents
          : [
              ...approvalEvents,
              ...(state === "failed"
                ? [
                    event("action.failed", 13, {
                      stageId: "spec",
                      actionId: "approve-outline",
                      reason: "Turn failed",
                    }),
                    event("run.failed", 14, { reason: "Turn failed" }),
                  ]
                : [
                    event("action.started", 13, {
                      stageId: "spec",
                      actionId: "__stop__",
                      idempotencyKey: "run-1:spec:__stop__:interrupt",
                    }),
                    event("action.started", 14, {
                      stageId: "spec",
                      actionId: "__stop__",
                      idempotencyKey:
                        "run-1:spec:__stop__:interrupt-after-active",
                    }),
                    event("run.stopped", 15),
                  ]),
            ];
      render(
        <RunDetails
          projection={project(events)!}
          comment=""
          setComment={() => undefined}
          submitting={false}
          actionError=""
          liveError=""
          onApproval={() => undefined}
          onStop={() => undefined}
        />,
      );

      const done = screen.getByRole("region", { name: "Done" });
      expect(within(done).getByText(status)).toBeTruthy();
      expect(within(done).getByText(label)).toBeTruthy();
      const activeStage = screen.getByRole("region", { name: spec });
      expect(activeStage).toBeTruthy();
      expect(
        within(activeStage).getAllByText(actionStatus).length,
      ).toBeGreaterThan(0);
      expect(screen.queryByText("All stages complete")).toBeNull();
    },
  );

  it("posts the selected approval decision and comment, and ignores duplicate or out-of-order SSE events", async () => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(_input);
        if (url.endsWith("/review-documents"))
          return jsonResponse(reviewDocumentsResponse([], undefined, false));
        if (init?.method === "POST")
          return jsonResponse({ run: responseRun().run });
        if (url.endsWith("/events")) throw new Error("SSE is not fetched");
        return jsonResponse(responseRun());
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);

    expect(await screen.findByText("MANUAL · project-1")).toBeTruthy();
    expect(
      await screen.findByText("Should the helper preserve underscores?"),
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Comment/), {
      target: { value: "Keep the API small" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/approvals/approve-outline",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({
            decision: "approve",
            comment: "Keep the API small",
          }),
        }),
      ),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5));

    fireEvent.click(screen.getByRole("button", { name: "Request changes" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/runs/run-1/approvals/approve-outline",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ decision: "changes_requested", comment: "" }),
        }),
      ),
    );
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(7));

    const source = MockEventSource.instances[0]!;
    const latest = event("action.succeeded", 16, {
      stageId: "spec",
      actionId: "approve-outline",
      summary: "Approved.",
    });
    const approved = event("approval.approved", 13, {
      stageId: "spec",
      actionId: "approve-outline",
      comment: "Approved.",
    });
    const turnStarted = event("action.started", 14, {
      stageId: "spec",
      actionId: "spec-turn",
      idempotencyKey: "run-1:spec:spec-turn:turn-2",
    });
    const turnSucceeded = event("action.succeeded", 15, {
      stageId: "spec",
      actionId: "spec-turn",
      summary: "Spec complete.",
    });
    source.send(latest);
    source.send(latest);
    source.send(turnSucceeded);
    source.send(turnStarted);
    source.send(approved);
    expect(await screen.findByText("Approved.")).toBeTruthy();
    expect(source.closed).toBe(false);
  });

  it("uses the project name from the existing projects endpoint", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/projects")
        return jsonResponse({
          projects: [{ id: "project-1", name: "Petals sandbox" }],
        });
      if (String(input).endsWith("/review-documents"))
        return jsonResponse(reviewDocumentsResponse([], undefined, false));
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);

    expect(await screen.findByText("MANUAL · Petals sandbox")).toBeTruthy();
  });

  it("cleans up the event stream and surfaces malformed live events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).endsWith("/review-documents")
          ? jsonResponse(reviewDocumentsResponse([], undefined, false))
          : jsonResponse(responseRun()),
      ),
    );
    const { unmount } = render(<RunView runId="run-1" />);
    await screen.findByText("Should the helper preserve underscores?");
    const source = MockEventSource.instances[0]!;
    source.send({ runId: "run-1", seq: "bad", type: "run.succeeded" });
    expect(await screen.findByRole("status")).toBeTruthy();
    unmount();
    expect(source.closed).toBe(true);
  });

  it("isolates run histories, pending responses, SSE, and project names when runId changes", async () => {
    const runOne = responseForRun("run-one", "Run one issue", "project-one");
    const runTwo = responseForRun("run-two", "Run two issue", "project-two");
    const runOneRefresh = deferred<Response>();
    const runOneProjects = deferred<Response>();
    const runTwoResponse = deferred<Response>();
    const runTwoProjects = deferred<Response>();
    let runOneGets = 0;
    let projectsGets = 0;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/review-documents"))
          return jsonResponse(reviewDocumentsResponse([], undefined, false));
        if (url === "/api/runs/run-one/stop")
          return jsonResponse({ run: runOne.run });
        if (url === "/api/runs/run-one") {
          runOneGets += 1;
          return runOneGets === 1
            ? jsonResponse(runOne)
            : runOneRefresh.promise;
        }
        if (url === "/api/runs/run-two") return runTwoResponse.promise;
        if (url === "/api/projects") {
          projectsGets += 1;
          return projectsGets === 1
            ? runOneProjects.promise
            : runTwoProjects.promise;
        }
        throw new Error("Unexpected request: " + url);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<RunView runId="run-one" />);

    expect(await screen.findByText("Run one issue")).toBeTruthy();
    expect(screen.getByText("MANUAL · project-one")).toBeTruthy();
    const runOneSource = MockEventSource.instances[0]!;
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(runOneGets).toBe(2));

    rerender(<RunView runId="run-two" />);
    expect(screen.getByRole("status").textContent).toContain("Loading run");
    expect(screen.queryByText("Run one issue")).toBeNull();
    await act(async () => {
      runTwoResponse.resolve(jsonResponse(runTwo));
      await runTwoResponse.promise;
    });
    expect(await screen.findByText("Run two issue")).toBeTruthy();
    expect(screen.getByText("MANUAL · project-two")).toBeTruthy();
    const runTwoSource = MockEventSource.instances[1]!;
    expect(runOneSource.closed).toBe(true);

    await act(async () => {
      runOneProjects.resolve(
        jsonResponse({
          projects: [{ id: "project-one", name: "Old project name" }],
        }),
      );
      runOneRefresh.resolve(jsonResponse(runOne));
      await Promise.all([runOneProjects.promise, runOneRefresh.promise]);
    });
    expect(screen.getByText("Run two issue")).toBeTruthy();
    expect(screen.getByText("MANUAL · project-two")).toBeTruthy();
    expect(screen.queryByText("MANUAL · Old project name")).toBeNull();

    await act(async () => {
      runTwoProjects.resolve(
        jsonResponse({
          projects: [{ id: "project-two", name: "New project name" }],
        }),
      );
      await runTwoProjects.promise;
    });
    expect(await screen.findByText("MANUAL · New project name")).toBeTruthy();

    runOneSource.send({
      ...event("run.succeeded", 13),
      runId: "run-one",
    });
    runTwoSource.send({
      ...event("action.succeeded", 13, {
        stageId: "spec",
        actionId: "approve-outline",
        summary: "Run two update",
      }),
      runId: "run-two",
    });
    expect(await screen.findByText("Run two update")).toBeTruthy();
    expect(screen.getByText("Run two issue")).toBeTruthy();
    expect(screen.queryByText("Run one issue")).toBeNull();
  });

  it("renders safe Markdown, switches documents, and approves only the displayed current revision", async () => {
    const oldDocument = reviewDocument(
      "doc-1",
      1,
      "# Earlier proposal\n\nEarlier text.",
      "Earlier proposal",
    );
    const currentDocument = reviewDocument(
      "doc-2",
      2,
      [
        "# Current proposal",
        "\nA complete draft with a nested sample:\n",
        "```md\n# Inner draft\n- nested item\n```",
        "\n| Item | State |\n| --- | --- |\n| Draft | Ready |",
        "\n[Safe docs](https://example.test/review)",
        "\n[unsafe](javascript:alert(1))",
        "\n[obfuscated](java&#x09;script:alert(1))",
        "\n![remote tracking pixel](https://attacker.test/pixel.png)",
        "\n<script>window.compromised = true</script>",
      ].join("\n"),
      "Current proposal",
    );
    const currentContent = deferred<Response>();
    let currentContentRequests = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/review-documents"))
        return jsonResponse(
          reviewDocumentsResponse([oldDocument, currentDocument], currentDocument),
        );
      if (url.endsWith("/review-documents/doc-1"))
        return jsonResponse(reviewDocumentResponse(oldDocument));
      if (url.endsWith("/review-documents/doc-2")) {
        currentContentRequests += 1;
        return currentContentRequests === 1
          ? currentContent.promise
          : jsonResponse(reviewDocumentResponse(currentDocument));
      }
      if (init?.method === "POST") return jsonResponse({ run: responseRun().run });
      if (url.endsWith("/events")) throw new Error("SSE is not fetched");
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<RunView runId="run-1" />);

    expect(await screen.findByText("Loading document…")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
    await act(async () => {
      currentContent.resolve(jsonResponse(reviewDocumentResponse(currentDocument)));
      await currentContent.promise;
    });
    expect(await screen.findByRole("heading", { name: "Current proposal", level: 1 })).toBeTruthy();
    expect(screen.getAllByText("spec · revision 2").length).toBeGreaterThan(0);
    const documentRegion = screen.getByRole("region", { name: "Document content" });
    documentRegion.focus();
    expect(document.activeElement).toBe(documentRegion);
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.getByText(/Inner draft/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "unsafe" })).toBeNull();
    expect(screen.queryByRole("link", { name: "obfuscated" })).toBeNull();
    expect(screen.getByRole("link", { name: "Safe docs" }).getAttribute("href")).toBe(
      "https://example.test/review",
    );
    expect(
      [...container.querySelectorAll(".markdown a")].every((link) =>
        !/javascript:/i.test(
          [...(link.getAttribute("href") ?? "")]
            .filter((character) => {
              const code = character.charCodeAt(0);
              return code > 0x20 && code !== 0x7f;
            })
            .join(""),
        ),
      ),
    ).toBe(true);
    expect(container.querySelector('a[href=""]')).toBeNull();
    expect(container.querySelector('img, link[rel="preload"][as="image"]')).toBeNull();
    expect(container.textContent).toContain("[Image omitted: remote tracking pixel]");
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).includes("attacker.test")),
    ).toBe(false);
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getAllByRole("link", { name: /View in T3/ })[0]?.getAttribute("href")).toBe(
      "t3-thread://v1/thread-1",
    );

    const currentChoice = screen.getByRole("button", {
      name: /Current proposal.*spec · revision 2/s,
    });
    const oldChoice = screen.getByRole("button", {
      name: /Earlier proposal.*spec · revision 1/s,
    });
    fireEvent.click(oldChoice);
    expect(await screen.findByRole("heading", { name: "Earlier proposal" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);
    expect(fetchMock.mock.calls.some(([url, init]) =>
      String(url).includes("/approvals/") && init?.method === "POST",
    )).toBe(false);

    fireEvent.click(currentChoice);
    expect(await screen.findByText(/A complete draft with a nested sample/)).toBeTruthy();
    const approve = screen.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(false));
    fireEvent.click(approve);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url, init]) =>
        String(url).endsWith("/approvals/approve-outline") &&
        init?.method === "POST",
      )).toBe(true),
    );
    const post = fetchMock.mock.calls.find(([url, init]) =>
      String(url).endsWith("/approvals/approve-outline") && init?.method === "POST",
    );
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      decision: "approve",
      reviewedDocument: {
        runId: "run-1",
        stageId: "spec",
        actionId: "spec-turn",
        documentId: "doc-2",
        revision: 2,
      },
    });
  });

  it.each(["missing", "rejected"] as const)(
    "shows %s documents as unavailable, keeps request changes usable, and omits a token",
    async (reason) => {
      const fetchMock = vi.fn(
        async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.endsWith("/review-documents"))
            return jsonResponse(
              reviewDocumentsResponse([], undefined, true, reason),
            );
          if (init?.method === "POST")
            return jsonResponse({ run: responseRun().run });
          if (url.endsWith("/events")) throw new Error("SSE is not fetched");
          return jsonResponse(responseRun());
        },
      );
      vi.stubGlobal("fetch", fetchMock);
      render(<RunView runId="run-1" />);

      expect(
        await screen.findByText(
          reason === "rejected"
            ? /required review document was rejected/
            : /No current review document is available/,
        ),
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled"),
      ).toBe(true);
      const requestChanges = screen.getByRole("button", {
        name: "Request changes",
      });
      expect(requestChanges.hasAttribute("disabled")).toBe(false);
      fireEvent.click(requestChanges);
      await waitFor(() =>
        expect(
          fetchMock.mock.calls.some(
            ([url, init]) =>
              String(url).endsWith("/approvals/approve-outline") &&
              init?.method === "POST",
          ),
        ).toBe(true),
      );
      const post = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).endsWith("/approvals/approve-outline") &&
          init?.method === "POST",
      );
      expect(JSON.parse(String(post?.[1]?.body))).toEqual({
        decision: "changes_requested",
        comment: "",
      });
    },
  );

  it("reports document-list loading and errors, and retries", async () => {
    let listRequests = 0;
    const firstList = deferred<Response>();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/review-documents")) {
        listRequests += 1;
        return listRequests === 1
          ? firstList.promise
          : jsonResponse(reviewDocumentsResponse([], undefined, false));
      }
      if (url.endsWith("/events")) throw new Error("SSE is not fetched");
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);

    expect(await screen.findByText("Loading review documents…")).toBeTruthy();
    await act(async () => {
      firstList.resolve(errorResponse(503, "documents are temporarily unavailable"));
      await firstList.promise;
    });
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Could not load review documents",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(listRequests).toBe(2));
    const approve = await screen.findByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(false));
  });

  it("coalesces replayed SSE document refreshes and loads the latest pending document", async () => {
    const currentDocument = reviewDocument(
      "doc-replayed",
      1,
      "# Captured proposal body",
      "Captured proposal",
    );
    let listRequests = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/review-documents")) {
        listRequests += 1;
        return jsonResponse(
          listRequests === 1
            ? reviewDocumentsResponse([], undefined, false)
            : reviewDocumentsResponse([currentDocument], currentDocument),
        );
      }
      if (url.endsWith("/review-documents/doc-replayed"))
        return jsonResponse(reviewDocumentResponse(currentDocument));
      if (url.endsWith("/events")) throw new Error("SSE is not fetched");
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);
    expect(
      await screen.findByText("No review documents have been captured for this run."),
    ).toBeTruthy();

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.send(
        event("review.document.captured", 13, {
          documentId: currentDocument.documentId,
          sourceOutputId: currentDocument.sourceOutputId,
          stageId: currentDocument.stageId,
          actionId: currentDocument.actionId,
          title: currentDocument.title,
          revision: currentDocument.revision,
          markdown: currentDocument.markdown,
        }),
      );
      for (let seq = 14; seq < 34; seq++)
        source.send(
          event("action.started", seq, {
            stageId: "spec",
            actionId: "approve-outline",
            idempotencyKey: `run-1:spec:approve-outline:replay-${seq}`,
          }),
        );
    });
    expect(listRequests).toBe(1);
    expect(await screen.findByRole("heading", { name: "Captured proposal body" })).toBeTruthy();
    expect(listRequests).toBe(2);
    await new Promise((resolve) => window.setTimeout(resolve, 150));
    expect(listRequests).toBe(2);
  });

  it("refreshes a stale approval and requires selecting the refreshed revision", async () => {
    const revisionOne = reviewDocument("doc-1", 1, "# Proposal one", "Proposal");
    const revisionTwo = reviewDocument("doc-2", 2, "# Proposal two", "Proposal");
    let listRequests = 0;
    let approvalPosts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/review-documents")) {
        listRequests += 1;
        const document = listRequests === 1 ? revisionOne : revisionTwo;
        return jsonResponse(reviewDocumentsResponse([document], document));
      }
      if (url.endsWith("/review-documents/doc-1"))
        return jsonResponse(reviewDocumentResponse(revisionOne));
      if (url.endsWith("/review-documents/doc-2"))
        return jsonResponse(reviewDocumentResponse(revisionTwo));
      if (url.endsWith("/approvals/approve-outline") && init?.method === "POST") {
        approvalPosts += 1;
        return approvalPosts === 1
          ? errorResponse(409, "Review changed or is unavailable. Refresh and review the current document before approving.")
          : jsonResponse({ run: responseRun().run });
      }
      if (url.endsWith("/events")) throw new Error("SSE is not fetched");
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);

    expect(await screen.findByRole("heading", { name: "Proposal" })).toBeTruthy();
    const firstApprove = screen.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(firstApprove.hasAttribute("disabled")).toBe(false));
    fireEvent.click(firstApprove);
    expect(
      await screen.findByText(/Select the current revision in Documents/),
    ).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Proposal.*spec · revision 2/s })).toBeTruthy();
    await waitFor(() => expect(approvalPosts).toBe(1));
    expect(screen.getByRole("button", { name: "Approve" }).hasAttribute("disabled")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /Proposal.*spec · revision 2/s }));
    expect(await screen.findByRole("heading", { name: "Proposal two" })).toBeTruthy();
    expect(screen.queryByText(/Select the current revision in Documents/)).toBeNull();
    const approve = screen.getByRole("button", { name: "Approve" });
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(false));
    fireEvent.click(approve);
    await waitFor(() => expect(approvalPosts).toBe(2));
    const approvalBodies = fetchMock.mock.calls
      .filter(([url, init]) => String(url).endsWith("/approvals/approve-outline") && init?.method === "POST")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(approvalBodies[1]).toMatchObject({
      reviewedDocument: { documentId: "doc-2", revision: 2 },
    });
  });
});
