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
    const approval = screen
      .getAllByText("Approve outline")[0]!
      .closest("article")!;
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
    const approval = screen
      .getAllByText("Approve outline")[0]!
      .closest("article")!;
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

    const approval = screen
      .getAllByText("Approve outline")[0]!
      .closest("article")!;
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
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));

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
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(6));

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
      return jsonResponse(responseRun());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<RunView runId="run-1" />);

    expect(await screen.findByText("MANUAL · Petals sandbox")).toBeTruthy();
  });

  it("cleans up the event stream and surfaces malformed live events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(responseRun())),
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
});
