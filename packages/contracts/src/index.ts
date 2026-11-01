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

export const modelSelectionSchema = z.object({
  instanceId: z.string().min(1),
  model: z.string().min(1),
});

export const attachmentSchema = z.object({
  type: z.enum(["image", "file"]),
  id: z.string().min(1),
  name: z.string().min(1),
  mimeType: z.string().min(1),
  sizeBytes: z.number().int().min(0),
});

export const modelsResponseSchema = z.object({
  providers: z.array(
    z.object({
      instanceId: z.string().min(1),
      name: z.string().min(1),
      kind: z.string().min(1),
      models: z.array(
        z.object({ id: z.string().min(1), label: z.string().optional() }),
      ),
    }),
  ),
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
  modelSelection: modelSelectionSchema.optional(),
  attachments: z.array(attachmentSchema).max(8).optional(),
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
  pass: z.number().int().positive(),
  budget: z.number().int().positive().default(3),
  status: taskProgressStatusSchema,
});

const runEventBaseSchema = z.object({
  runId: z.string().min(1),
  seq: z.number().int().positive(),
  at: z.iso.datetime(),
});

export const reviewDocumentMaxBytes = 256 * 1024;
const reviewDocumentContentSchema = z.string().refine(
  (content) =>
    new TextEncoder().encode(content).byteLength <= reviewDocumentMaxBytes,
  `Review documents must not exceed ${reviewDocumentMaxBytes} UTF-8 bytes.`,
);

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
    type: z.literal("review.document.captured"),
    documentId: z.string().min(1),
    sourceOutputId: z.string().min(1),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    title: z.string().trim().min(1).max(200),
    revision: z.number().int().positive(),
    markdown: reviewDocumentContentSchema,
  }),
  runEventBaseSchema.extend({
    type: z.literal("review.document.rejected"),
    sourceOutputId: z.string().min(1),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    reason: z.literal("too_large"),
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
    type: z.literal("ship.passes_granted"),
    stageId: z.string().min(1),
    actionId: z.string().min(1),
    task: z.number().int().positive(),
    passes: z.number().int().min(1).max(10),
    budget: z.number().int().positive(),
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

function parsePetalsJson(block: string): PetalsTurnResult | null {
  try {
    const result = petalsTurnResultSchema.safeParse(JSON.parse(block.trim()));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

type FencedBlock = {
  start: number;
  end: number;
  language: string;
  body: string;
};

function markdownFencedBlocks(text: string): FencedBlock[] {
  const blocks: FencedBlock[] = [];
  const lines = text.matchAll(/[^\n]*(?:\n|$)/g);
  let offset = 0;
  let fence:
    | {
        start: number;
        bodyStart: number;
        char: string;
        length: number;
        language: string;
      }
    | undefined;

  for (const match of lines) {
    const line = match[0];
    if (!line) continue;
    const content = line.replace(/\r?\n$/, "");
    if (!fence) {
      const opener = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(content);
      const inlineCompact = opener
        ? undefined
        : /(^|[^`])(`{3,})petals\b[ \t]*([\s\S]*?)\2[ \t]*$/.exec(content);
      const inlineOpener = opener || inlineCompact
        ? undefined
        : /(^|[^`])(`{3,})petals[ \t]*$/.exec(content);
      if (inlineCompact) {
        blocks.push({
          start: offset + inlineCompact.index + inlineCompact[1]!.length,
          end: offset + line.length,
          language: "petals",
          body: inlineCompact[3]!,
        });
      } else if (opener || inlineOpener) {
        const marker = opener ? opener[1]! : inlineOpener![2]!;
        const info = opener ? opener[2]!.trim() : "petals";
        const start = opener
          ? offset
          : offset + inlineOpener!.index + inlineOpener![1]!.length;
        // Support the adapter's existing compact, single-line petals form.
        const inline = new RegExp(
          `${marker}petals\\b[ \\t]*([\\s\\S]*?)[ \\t]*${marker}[ \\t]*$`,
        ).exec(content);
        if (inline) {
          blocks.push({
            start,
            end: offset + line.length,
            language: "petals",
            body: inline[1]!,
          });
        } else {
          const language = /^(\S+)/.exec(info)?.[1] ?? "";
          fence = {
            start,
            bodyStart: offset + line.length,
            char: marker[0]!,
            length: marker.length,
            language,
          };
        }
      }
    } else {
      const closing = new RegExp(
        `^ {0,3}${fence.char}{${fence.length},}[ \\t]*$`,
      ).test(content);
      if (closing) {
        if (fence.language === "petals") {
          blocks.push({
            start: fence.start,
            end: offset + line.length,
            language: fence.language,
            body: text.slice(fence.bodyStart, offset),
          });
        }
        fence = undefined;
      }
    }
    offset += line.length;
  }
  return blocks;
}

/** Parses the last top-level petals block and removes only it from the Markdown. */
export function parsePetalsReply(text: string): {
  result: PetalsTurnResult;
  markdown: string;
} | null {
  const block = markdownFencedBlocks(text).at(-1);
  if (!block || block.language !== "petals") return null;
  const result = parsePetalsJson(block.body);
  if (!result) return null;
  return {
    result,
    markdown: `${text.slice(0, block.start)}${text.slice(block.end)}`.trim(),
  };
}

/** Returns the validated result in the last top-level fenced petals JSON block, or null. */
export function parsePetalsBlock(text: string): PetalsTurnResult | null {
  return parsePetalsReply(text)?.result ?? null;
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
  modelSelection: modelSelectionSchema.optional(),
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

export const reviewDocumentIdentitySchema = z.object({
  runId: z.string().min(1),
  stageId: z.string().min(1),
  actionId: z.string().min(1),
  documentId: z.string().min(1),
  revision: z.number().int().positive(),
});

export const reviewDocumentMetadataSchema = reviewDocumentIdentitySchema.extend({
  sourceOutputId: z.string().min(1),
  title: z.string().min(1),
});

export const pendingReviewApprovalSchema = z.object({
  stageId: z.string().min(1),
  actionId: z.string().min(1),
  documentRequired: z.boolean(),
  document: reviewDocumentIdentitySchema.optional(),
  unavailableReason: z.enum(["missing", "rejected"]).optional(),
});

export const reviewDocumentsResponseSchema = z.object({
  documents: z.array(reviewDocumentMetadataSchema),
  pendingApproval: pendingReviewApprovalSchema.nullable(),
});

export const reviewDocumentResponseSchema = z.object({
  document: reviewDocumentMetadataSchema.extend({ markdown: z.string() }),
});

export const approvalRequestSchema = z.object({
  decision: z.enum(["approve", "changes_requested"]),
  comment: z.string().default(""),
  reviewedDocument: reviewDocumentIdentitySchema.optional(),
});

export const approvalResponseSchema = z.object({ run: runSchema });

export const stopResponseSchema = z.object({ run: runSchema });

export const grantPassesRequestSchema = z.object({
  passes: z.number().int().min(1).max(10),
});

export const grantPassesResponseSchema = z.object({ run: runSchema });

export type AgentTurnAction = z.infer<typeof agentTurnActionSchema>;
export type ApprovalAction = z.infer<typeof approvalActionSchema>;
export type ModelOption = z.infer<typeof modelOptionSchema>;
export type ModelSelection = z.infer<typeof modelSelectionSchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type ModelsResponse = z.infer<typeof modelsResponseSchema>;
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
export type ReviewDocumentMetadata = z.infer<typeof reviewDocumentMetadataSchema>;
export type ReviewDocumentIdentity = z.infer<typeof reviewDocumentIdentitySchema>;
export type PendingReviewApproval = z.infer<typeof pendingReviewApprovalSchema>;
export type ReviewDocumentsResponse = z.infer<typeof reviewDocumentsResponseSchema>;
export type ReviewDocumentResponse = z.infer<typeof reviewDocumentResponseSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
