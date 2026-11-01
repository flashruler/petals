import { describe, expect, it } from "vitest";
import {
  actionSchema,
  attachmentSchema,
  approvalActionSchema,
  approvalRequestSchema,
  createIssueRequestSchema,
  grantPassesRequestSchema,
  grantPassesResponseSchema,
  issueSchema,
  modelSelectionSchema,
  modelsResponseSchema,
  parsePetalsBlock,
  parsePetalsReply,
  petalsTurnResultSchema,
  pipelineDefinitionSchema,
  runEventSchema,
  runSchema,
  shipRelayActionSchema,
  stageSchema,
  agentTurnActionSchema,
  type RunEvent,
  type PipelineDefinition,
} from "../src/index.js";

const issue = {
  id: "issue-1",
  source: "manual",
  title: "Add slugify",
  body: "Please add a slugify helper.",
  projectId: "project-1",
  createdAt: "2026-10-30T16:00:00.000Z",
} as const;

const pipeline: PipelineDefinition = {
  id: "flow",
  version: "1",
  name: "Flow",
  config: { shipModel: "claude-sonnet", nested: { enabled: true } },
  stages: [
    {
      id: "study",
      name: "Study",
      actions: [
        {
          id: "study-turn",
          name: "Study issue",
          type: "agent-turn",
          prompt: "Study {{issue.title}}\n{{issue.body}}\n{{run.comment}}",
        },
      ],
    },
  ],
};

const stamp = { runId: "run-1", seq: 1, at: "2026-10-30T16:00:00.000Z" };

const eventFixtures: RunEvent[] = [
  {
    ...stamp,
    type: "run.created",
    issue,
    pipeline,
    worktreeBranch: "feat/petals-run-1",
  },
  { ...stamp, type: "thread.attached", threadId: "thread-1" },
  { ...stamp, type: "stage.started", stageId: "study" },
  { ...stamp, type: "stage.succeeded", stageId: "study" },
  {
    ...stamp,
    type: "action.started",
    stageId: "study",
    actionId: "study-turn",
    idempotencyKey: "run-1:study:study-turn:1",
  },
  {
    ...stamp,
    type: "action.succeeded",
    stageId: "study",
    actionId: "study-turn",
    summary: "Studied",
  },
  {
    ...stamp,
    type: "action.failed",
    stageId: "study",
    actionId: "study-turn",
    reason: "Failed",
  },
  {
    ...stamp,
    type: "action.needs_input",
    stageId: "spec",
    actionId: "spec-turn",
    summary: "Need a decision",
    question: "Which option?",
  },
  {
    ...stamp,
    type: "review.document.captured",
    documentId: "review:spec:spec-turn:output-1",
    sourceOutputId: "t3:run-1:message-1",
    stageId: "spec",
    actionId: "spec-turn",
    title: "Draft spec",
    revision: 1,
    markdown: "# Draft spec\n\nDetails.",
  },
  {
    ...stamp,
    type: "review.document.rejected",
    sourceOutputId: "t3:run-1:message-2",
    stageId: "spec",
    actionId: "spec-turn",
    reason: "too_large",
  },
  {
    ...stamp,
    type: "action.needs_user_in_t3",
    stageId: "study",
    actionId: "study-turn",
    reason: "T3 has a pending request",
  },
  {
    ...stamp,
    type: "approval.approved",
    stageId: "spec",
    actionId: "outline",
    comment: "Looks good",
  },
  {
    ...stamp,
    type: "approval.changes_requested",
    stageId: "spec",
    actionId: "outline",
    comment: "Keep it small",
  },
  {
    ...stamp,
    type: "ship.task_progress",
    stageId: "ship",
    actionId: "ship",
    tasks: [
      { task: 1, pass: 1, budget: 3, status: "pending" },
      { task: 2, pass: 2, budget: 3, status: "in progress" },
      { task: 3, pass: 3, budget: 3, status: "accepted" },
      { task: 4, pass: 1, budget: 3, status: "exhausted" },
      { task: 5, pass: 1, budget: 3, status: "skipped" },
    ],
  },
  {
    ...stamp,
    type: "ship.passes_granted",
    stageId: "ship",
    actionId: "ship",
    task: 4,
    passes: 2,
    budget: 5,
  },
  {
    ...stamp,
    type: "ship.model_changed",
    stageId: "ship",
    actionId: "ship",
    phase: "ship",
    instanceId: "codex",
    model: "gpt-6.1-sol",
    modelOptions: [
      { id: "reasoningEffort", value: "medium" },
      { id: "parallelTools", value: true },
    ],
  },
  { ...stamp, type: "run.succeeded" },
  { ...stamp, type: "run.failed", reason: "Missing petals block" },
  { ...stamp, type: "run.stopped" },
];

describe("contracts", () => {
  it("accepts optional issue launch settings and model listings", () => {
    expect(issueSchema.parse(issue)).toEqual(issue);
    const modelSelection = {
      instanceId: "claude-main",
      model: "claude-opus-5-5",
    };
    const attachment = {
      type: "image" as const,
      id: "attachment-1",
      name: "diagram.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    };
    expect(modelSelectionSchema.parse(modelSelection)).toEqual(modelSelection);
    expect(attachmentSchema.parse(attachment)).toEqual(attachment);
    expect(
      issueSchema.parse({
        ...issue,
        modelSelection,
        attachments: [attachment],
      }),
    ).toEqual({
      ...issue,
      modelSelection,
      attachments: [attachment],
    });
    expect(
      modelsResponseSchema.parse({
        providers: [
          {
            instanceId: "claude-main",
            name: "Claude Main",
            kind: "claude",
            models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }],
          },
        ],
      }).providers,
    ).toHaveLength(1);
  });

  it.each([
    [agentTurnActionSchema, pipeline.stages[0]?.actions[0]],
    [
      approvalActionSchema,
      {
        id: "approval",
        name: "Approve outline",
        type: "approval",
        sendOnApprove: "approved",
        sendOnChanges: "revise",
      },
    ],
    [
      shipRelayActionSchema,
      {
        id: "ship",
        name: "Ship",
        type: "ship-relay",
        prompt: "Ship the change",
        shipModel: "ship",
        shipModelOptions: [{ id: "reasoningEffort", value: "medium" }],
        returnModel: "original",
        instancePicker: "~/.claude_work/skills/ship-plan/pick-account.sh",
      },
    ],
  ])("round-trips action variant %s", (schema, action) => {
    const parsed = schema.parse(JSON.parse(JSON.stringify(action)));
    expect(parsed).toEqual(action);
    expect(actionSchema.parse(parsed)).toEqual(action);
  });

  it("round-trips every run event variant", () => {
    for (const event of eventFixtures) {
      expect(runEventSchema.parse(JSON.parse(JSON.stringify(event)))).toEqual(
        event,
      );
    }
  });

  it("defaults legacy progress budgets and accepts a larger budget", () => {
    const legacy = runEventSchema.parse({
      ...stamp,
      type: "ship.task_progress",
      stageId: "ship",
      actionId: "ship",
      tasks: [{ task: 1, pass: 1, status: "accepted" }],
    });
    expect(legacy).toMatchObject({
      tasks: [{ task: 1, pass: 1, budget: 3, status: "accepted" }],
    });

    expect(
      runEventSchema.parse({
        ...stamp,
        type: "ship.task_progress",
        stageId: "ship",
        actionId: "ship",
        tasks: [{ task: 6, pass: 4, budget: 5, status: "in progress" }],
      }),
    ).toMatchObject({
      tasks: [{ task: 6, pass: 4, budget: 5, status: "in progress" }],
    });
  });

  it("validates grants between one and ten passes", () => {
    expect(grantPassesRequestSchema.parse({ passes: 2 })).toEqual({
      passes: 2,
    });
    expect(() => grantPassesRequestSchema.parse({ passes: 0 })).toThrow();
    expect(() => grantPassesRequestSchema.parse({ passes: 11 })).toThrow();
    expect(
      grantPassesResponseSchema.parse({
        run: {
          id: "run-1",
          issueId: issue.id,
          pipelineId: pipeline.id,
          pipelineVersion: pipeline.version,
          threadId: null,
          worktreeBranch: "feat/petals-run-1",
          status: "running",
          currentStageId: "ship",
          createdAt: issue.createdAt,
        },
      }),
    ).toHaveProperty("run.id", "run-1");
  });

  it("round-trips pipeline, stage, issue, run, and API request schemas", () => {
    const run = {
      id: "run-1",
      issueId: issue.id,
      pipelineId: pipeline.id,
      pipelineVersion: pipeline.version,
      threadId: null,
      worktreeBranch: "feat/petals-run-1",
      status: "running",
      currentStageId: "study",
      createdAt: issue.createdAt,
    } as const;
    for (const [schema, value] of [
      [pipelineDefinitionSchema, pipeline],
      [stageSchema, pipeline.stages[0]],
      [issueSchema, issue],
      [runSchema, run],
      [
        createIssueRequestSchema,
        { title: "Add slugify", body: "Details", projectId: "project-1" },
      ],
      [approvalRequestSchema, { decision: "approve", comment: "Looks good" }],
      [
        approvalRequestSchema,
        {
          decision: "approve",
          comment: "Looks good",
          reviewedDocument: {
            runId: "run-1",
            stageId: "spec",
            actionId: "spec-turn",
            documentId: "doc-1",
            revision: 2,
          },
        },
      ],
      [
        petalsTurnResultSchema,
        {
          status: "needs_input",
          summary: "Need a decision",
          question: "Which option?",
        },
      ],
    ] as const) {
      const parsed = schema.parse(JSON.parse(JSON.stringify(value)));
      expect(parsed).toEqual(value);
    }
  });

  it("takes the last valid fenced petals block", () => {
    expect(
      parsePetalsBlock(
        'Earlier: ```petals\n{"status":"failed","summary":"old"}\n```\nFinal: ```petals\n{"status":"done","summary":"finished"}\n```',
      ),
    ).toEqual({
      status: "done",
      summary: "finished",
    });
  });

  it("parses a one-line petals block", () => {
    expect(
      parsePetalsBlock('```petals {"status":"done","summary":"ok"} ```'),
    ).toEqual({
      status: "done",
      summary: "ok",
    });
  });

  it.each([
    '```petals{"status":"done","summary":"ok"}```',
    'Final: ```petals{"status":"done","summary":"ok"}```',
  ])("preserves compact verdict compatibility: %s", (text) => {
    expect(parsePetalsBlock(text)).toEqual({ status: "done", summary: "ok" });
  });

  it("strips the verdict while preserving Markdown code fences", () => {
    const text = [
      "# Draft spec",
      "",
      "Example:",
      "```ts",
      'const sample = "```petals\\nnot a verdict\\n```";',
      "```",
      "",
      "```petals",
      '{"status":"needs_input","summary":"Ready","question":"Review?"}',
      "```",
    ].join("\n");
    expect(parsePetalsReply(text)).toEqual({
      result: {
        status: "needs_input",
        summary: "Ready",
        question: "Review?",
      },
      markdown: [
        "# Draft spec",
        "",
        "Example:",
        "```ts",
        'const sample = "```petals\\nnot a verdict\\n```";',
        "```",
      ].join("\n"),
    });
  });

  it("keeps a mid-sentence Petals fence mention from swallowing the verdict", () => {
    const text = [
      "# Spec",
      "Agents end with a ```petals JSON block.",
      "",
      "More spec",
      "```",
      "plain code",
      "```",
      "",
      "```petals",
      '{"status":"needs_input","summary":"ok"}',
      "```",
    ].join("\n");

    expect(parsePetalsReply(text)).toEqual({
      result: { status: "needs_input", summary: "ok" },
      markdown: [
        "# Spec",
        "Agents end with a ```petals JSON block.",
        "",
        "More spec",
        "```",
        "plain code",
        "```",
      ].join("\n"),
    });
  });

  it("enforces the review document content limit", () => {
    const event = eventFixtures.find(
      (item) => item.type === "review.document.captured",
    );
    expect(event).toBeDefined();
    expect(() =>
      runEventSchema.parse({
        ...event,
        markdown: "é".repeat(131_073),
      }),
    ).toThrow(/UTF-8 bytes/);
  });

  it("returns null for a missing or invalid last petals block", () => {
    expect(parsePetalsBlock("No result here")).toBeNull();
    expect(parsePetalsBlock('```petals\n{"status":"done",}\n```')).toBeNull();
    expect(
      parsePetalsBlock(
        '```petals\n{"status":"done","summary":"ok"}\n```\n```petals\nnot JSON\n```',
      ),
    ).toBeNull();
  });
});
