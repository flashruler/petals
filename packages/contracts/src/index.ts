import { z } from "zod";

export const agentTurnActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.literal("agent-turn"),
  prompt: z.string(),
});

export const approvalActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.literal("approval"),
  sendOnApprove: z.string(),
  sendOnChanges: z.string(),
});

export const modelOptionSchema = z.object({
  id: z.string().min(1),
  value: z.union([z.string(), z.boolean()]),
});

export const shipRelayActionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.literal("ship-relay"),
  prompt: z.string(),
  shipModel: z.string(),
  shipModelOptions: z.array(modelOptionSchema).optional(),
  returnModel: z.string(),
  returnModelOptions: z.array(modelOptionSchema).optional(),
  instancePicker: z.string(),
});

export const actionSchema = z.discriminatedUnion("type", [
  agentTurnActionSchema,
  approvalActionSchema,
  shipRelayActionSchema,
]);

export const stageSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  actions: z.array(actionSchema),
});

export const pipelineDefinitionSchema = z.object({
  id: z.string().min(1),
  version: z.string().min(1),
  name: z.string().min(1),
  config: z.record(z.string(), z.unknown()),
  stages: z.array(stageSchema),
});

export const issueSchema = z.object({
  id: z.string().min(1),
  source: z.literal("manual"),
  title: z.string().min(1),
  body: z.string(),
  projectId: z.string().min(1),
  createdAt: z.iso.datetime(),
});

export const runStatusSchema = z.enum([
  "running",
  "succeeded",
  "failed",
  "stopped",
]);

export const runSchema = z.object({
  id: z.string().min(1),
  issueId: z.string().min(1),
  pipelineId: z.string().min(1),
  pipelineVersion: z.string().min(1),
  threadId: z.string().nullable(),
  worktreeBranch: z.string(),
  status: runStatusSchema,
  currentStageId: z.string().nullable(),
  createdAt: z.iso.datetime(),
});

export const taskProgressStatusSchema = z.enum([
  "pending",
  "in progress",
  "accepted",
  "exhausted",
  "skipped",
]);

export const taskProgressSchema = z.object({
  task: z.number().int().positive(),
  pass: z.number().int().positive().max(3),
  status: taskProgressStatusSchema,
});

const runEventBaseSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
});

export const runEventSchema = z.discriminatedUnion("type", [
  runEventBaseSchema.extend({
    type: z.literal("run.created"),
    issue: issueSchema,
    pipeline: pipelineDefinitionSchema,
    worktreeBranch: z.string(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("thread.attached"),
    threadId: z.string().min(1),
  }),
  runEventBaseSchema.extend({
    type: z.literal("stage.started"),
    stageId: z.string().min(1),
  }),
  runEventBaseSchema.extend({
    type: z.literal("stage.succeeded"),
    stageId: z.string().min(1),
  }),
  runEventBaseSchema.extend({
    type: z.literal("action.started"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    idempotencyKey: z.string().min(1),
  }),
  runEventBaseSchema.extend({
    type: z.literal("action.succeeded"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    summary: z.string().optional(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("action.failed"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    reason: z.string(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("action.needs_input"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    summary: z.string(),
    question: z.string().optional(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("action.needs_user_in_t3"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    reason: z.string(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("approval.approved"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    comment: z.string(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("approval.changes_requested"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    comment: z.string(),
  }),
  runEventBaseSchema.extend({
    type: z.literal("ship.task_progress"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    tasks: z.array(taskProgressSchema),
  }),
  runEventBaseSchema.extend({
    type: z.literal("ship.model_changed"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    phase: z.enum(["ship", "return"]),
    instanceId: z.string().min(1),
    model: z.string().min(1),
    modelOptions: z.array(modelOptionSchema).optional(),
  }),
  runEventBaseSchema.extend({ type: z.literal("run.succeeded") }),
  runEventBaseSchema.extend({
    type: z.literal("run.failed"),
    reason: z.string(),
  }),
  runEventBaseSchema.extend({ type: z.literal("run.stopped") }),
]);

export const petalsTurnResultSchema = z.object({
  status: z.enum(["done", "needs_input", "failed"]),
  summary: z.string(),
  question: z.string().optional(),
});

/** Returns the validated result in the last fenced petals JSON block, or null. */
export function parsePetalsBlock(text: string): PetalsTurnResult | null {
  const blocks = text.matchAll(/```petals\b[ \t]*\r?\n?([\s\S]*?)```/g);
  let lastBlock: string | undefined;

  for (const match of blocks) lastBlock = match[1];
  if (lastBlock === undefined) return null;

  try {
    const result = petalsTurnResultSchema.safeParse(
      JSON.parse(lastBlock.trim()),
    );
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().optional(),
});

export const projectsResponseSchema = z.object({
  projects: z.array(projectSchema),
});

export const runIdParamsSchema = z.object({ id: z.string().min(1) });

export const approvalParamsSchema = z.object({
  id: z.string().min(1),
  actionId: z.string().min(1),
});

export const createIssueRequestSchema = z.object({
  title: z.string().trim().min(1),
  body: z.string(),
  projectId: z.string().min(1),
});

export const createIssueResponseSchema = z.object({
  issue: issueSchema,
  run: runSchema,
});

export const runsResponseSchema = z.object({
  runs: z.array(
    z.object({
      run: runSchema,
      issueTitle: z.string(),
      projectName: z.string(),
    }),
  ),
});

export const getRunResponseSchema = z.object({
  run: runSchema,
  issue: issueSchema,
  pipeline: pipelineDefinitionSchema,
  events: z.array(runEventSchema),
});

export const approvalRequestSchema = z.object({
  decision: z.enum(["approve", "changes_requested"]),
  comment: z.string().default(""),
});

export const approvalResponseSchema = z.object({ run: runSchema });

export const stopResponseSchema = z.object({ run: runSchema });

export type AgentTurnAction = z.infer<typeof agentTurnActionSchema>;
export type ApprovalAction = z.infer<typeof approvalActionSchema>;
export type ModelOption = z.infer<typeof modelOptionSchema>;
export type ShipRelayAction = z.infer<typeof shipRelayActionSchema>;
export type Action = z.infer<typeof actionSchema>;
export type Stage = z.infer<typeof stageSchema>;
export type PipelineDefinition = z.infer<typeof pipelineDefinitionSchema>;
export type Issue = z.infer<typeof issueSchema>;
export type Run = z.infer<typeof runSchema>;
export type RunStatus = z.infer<typeof runStatusSchema>;
export type TaskProgress = z.infer<typeof taskProgressSchema>;
export type RunEvent = z.infer<typeof runEventSchema>;
export type PetalsTurnResult = z.infer<typeof petalsTurnResultSchema>;
export type Project = z.infer<typeof projectSchema>;
export type RunIdParams = z.infer<typeof runIdParamsSchema>;
export type ApprovalParams = z.infer<typeof approvalParamsSchema>;
export type CreateIssueRequest = z.infer<typeof createIssueRequestSchema>;
export type CreateIssueResponse = z.infer<typeof createIssueResponseSchema>;
export type RunsResponse = z.infer<typeof runsResponseSchema>;
export type GetRunResponse = z.infer<typeof getRunResponseSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
