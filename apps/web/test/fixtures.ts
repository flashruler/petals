import type { Issue, PipelineDefinition, RunEvent } from "@petals/contracts";

export const issue: Issue = {
  id: "issue-1",
  source: "manual",
  title: "Add a slugify helper",
  body: "Lowercase and normalize words.",
  projectId: "project-1",
  createdAt: "2026-10-30T10:00:00.000Z",
};

export const pipeline: PipelineDefinition = {
  id: "flow",
  version: "1",
  name: "Flow",
  config: {},
  stages: [
    { id: "source", name: "Source", actions: [] },
    {
      id: "study",
      name: "Study",
      actions: [
        {
          id: "study-turn",
          name: "Study issue",
          type: "agent-turn",
          prompt: "Study",
        },
      ],
    },
    {
      id: "spec",
      name: "Spec",
      actions: [
        {
          id: "spec-turn",
          name: "Prepare spec",
          type: "agent-turn",
          prompt: "Spec",
        },
        {
          id: "approve-outline",
          name: "Approve outline",
          type: "approval",
          sendOnApprove: "Approved",
          sendOnChanges: "Revise",
        },
      ],
    },
    {
      id: "ship",
      name: "Ship",
      actions: [
        {
          id: "ship-relay",
          name: "Ship plan",
          type: "ship-relay",
          prompt: "Ship",
          shipModel: "ship",
          returnModel: "return",
          instancePicker: "picker",
        },
      ],
    },
  ],
};

export function event<T extends RunEvent["type"]>(
  type: T,
  seq: number,
  fields: Record<string, unknown> = {},
): Extract<RunEvent, { type: T }> {
  return {
    runId: "run-1",
    seq,
    at: new Date(Date.parse(issue.createdAt) + seq * 1000).toISOString(),
    type,
    ...fields,
  } as Extract<RunEvent, { type: T }>;
}

export const approvalEvents: RunEvent[] = [
  event("run.created", 1, {
    issue,
    pipeline,
    worktreeBranch: "feat/petals-run1",
  }),
  event("thread.attached", 2, { threadId: "thread-1" }),
  event("stage.started", 3, { stageId: "source" }),
  event("stage.succeeded", 4, { stageId: "source" }),
  event("stage.started", 5, { stageId: "study" }),
  event("action.started", 6, {
    stageId: "study",
    actionId: "study-turn",
    idempotencyKey: "run-1:study:study-turn:turn-1",
  }),
  event("action.succeeded", 7, {
    stageId: "study",
    actionId: "study-turn",
    summary: "Found the existing helpers and outlined the change.",
  }),
  event("stage.succeeded", 8, { stageId: "study" }),
  event("stage.started", 9, { stageId: "spec" }),
  event("action.started", 10, {
    stageId: "spec",
    actionId: "spec-turn",
    idempotencyKey: "run-1:spec:spec-turn:turn-1",
  }),
  event("action.needs_input", 11, {
    stageId: "spec",
    actionId: "spec-turn",
    summary: "Draft plan is ready.",
    question: "Should the helper preserve underscores?",
  }),
  event("action.started", 12, {
    stageId: "spec",
    actionId: "approve-outline",
    idempotencyKey: "run-1:spec:approve-outline:approval-1",
  }),
];

export const taskEvents: RunEvent[] = [
  event("run.created", 1, {
    issue,
    pipeline,
    worktreeBranch: "feat/petals-run1",
  }),
  event("thread.attached", 2, { threadId: "thread-1" }),
  event("stage.started", 3, { stageId: "source" }),
  event("stage.succeeded", 4, { stageId: "source" }),
  event("stage.started", 5, { stageId: "study" }),
  event("action.started", 6, {
    stageId: "study",
    actionId: "study-turn",
    idempotencyKey: "run-1:study:study-turn:turn-1",
  }),
  event("action.succeeded", 7, {
    stageId: "study",
    actionId: "study-turn",
    summary: "Study complete.",
  }),
  event("stage.succeeded", 8, { stageId: "study" }),
  event("stage.started", 9, { stageId: "spec" }),
  event("action.started", 10, {
    stageId: "spec",
    actionId: "spec-turn",
    idempotencyKey: "run-1:spec:spec-turn:turn-1",
  }),
  event("action.needs_input", 11, {
    stageId: "spec",
    actionId: "spec-turn",
    summary: "Spec is ready.",
    question: "Approve the outline?",
  }),
  event("action.started", 12, {
    stageId: "spec",
    actionId: "approve-outline",
    idempotencyKey: "run-1:spec:approve-outline:approval-1",
  }),
  event("approval.approved", 13, {
    stageId: "spec",
    actionId: "approve-outline",
    comment: "Approved.",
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
  event("stage.started", 18, { stageId: "ship" }),
  event("action.started", 19, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey: "run-1:ship:ship-relay:ship",
  }),
  event("action.started", 20, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey: "run-1:ship:ship-relay:configure-ship",
  }),
  event("ship.model_changed", 21, {
    stageId: "ship",
    actionId: "ship-relay",
    phase: "ship",
    instanceId: "codex-instance",
    model: "ship",
  }),
  event("action.started", 22, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey: "run-1:ship:ship-relay:send-ship-prompt",
  }),
  event("action.started", 23, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey:
      "@receipt:run-1%3Aship%3Aship-relay%3Asend-ship-prompt:t3-ship-run:ship-message",
  }),
  event("ship.task_progress", 24, {
    stageId: "ship",
    actionId: "ship-relay",
    tasks: [
      { task: 7, pass: 1, status: "in progress" },
      { task: 8, pass: 2, status: "accepted" },
    ],
  }),
  event("action.needs_user_in_t3", 25, {
    stageId: "ship",
    actionId: "ship-relay",
    reason: "A T3 request needs a response.",
  }),
];

export const shipModelEvents: RunEvent[] = [
  ...taskEvents,
  event("action.started", 26, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey: "run-1:ship:ship-relay:configure-return",
  }),
  event("ship.model_changed", 27, {
    stageId: "ship",
    actionId: "ship-relay",
    phase: "return",
    instanceId: "claude-instance",
    model: "return",
  }),
  event("action.succeeded", 28, {
    stageId: "ship",
    actionId: "ship-relay",
    summary: "Ship completed.",
  }),
  event("stage.succeeded", 29, { stageId: "ship" }),
  event("run.succeeded", 30),
];

export const stoppedShipEvents: RunEvent[] = [
  ...taskEvents,
  event("action.started", 26, {
    stageId: "ship",
    actionId: "__stop__",
    idempotencyKey: "run-1:ship:__stop__:interrupt",
  }),
  event("action.started", 27, {
    stageId: "ship",
    actionId: "ship-relay",
    idempotencyKey: "run-1:ship:ship-relay:configure-return",
  }),
  event("ship.model_changed", 28, {
    stageId: "ship",
    actionId: "ship-relay",
    phase: "return",
    instanceId: "claude-instance",
    model: "return",
  }),
  event("action.started", 29, {
    stageId: "ship",
    actionId: "__stop__",
    idempotencyKey: "run-1:ship:__stop__:interrupt-after-active",
  }),
  event("run.stopped", 30),
];

export function responseRun(events: RunEvent[] = approvalEvents) {
  return {
    run: {
      id: "run-1",
      issueId: issue.id,
      pipelineId: pipeline.id,
      pipelineVersion: pipeline.version,
      threadId: "thread-1",
      worktreeBranch: "feat/petals-run1",
      status: "running" as const,
      currentStageId: "spec",
      createdAt: issue.createdAt,
    },
    issue,
    pipeline,
    events,
  };
}
