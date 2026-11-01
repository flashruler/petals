import type {
  Action,
  PipelineDefinition,
  Run,
  RunEvent,
  Stage,
} from "@petals/contracts";

export type ActionStatus =
  | "pending"
  | "in_progress"
  | "succeeded"
  | "failed"
  | "needs_input"
  | "needs_user_in_t3";
export type StageStatus = "pending" | "in_progress" | "succeeded" | "failed";

export interface ProjectedAction {
  action: Action;
  status: ActionStatus;
  summary?: string;
  reason?: string;
  question?: string;
  tasks?: Extract<RunEvent, { type: "ship.task_progress" }>["tasks"];
  modelChanges?: Extract<RunEvent, { type: "ship.model_changed" }>[];
}

export interface ProjectedStage {
  stage: Stage;
  status: StageStatus;
  actions: ProjectedAction[];
}

export interface RunProjection {
  run: Run;
  issue: Extract<RunEvent, { type: "run.created" }>["issue"];
  pipeline: PipelineDefinition;
  stages: ProjectedStage[];
  events: RunEvent[];
  awaitingApproval?: { stageId: string; actionId: string; question?: string };
  needsUserInT3?: { actionId: string; reason: string };
  lastSummary?: string;
}

/** Pure event projection shared by the server and browser. */
export function project(events: RunEvent[]): RunProjection | null {
  const created = events.find((event) => event.type === "run.created");
  if (!created || created.type !== "run.created") return null;
  const run: Run = {
    id: created.runId,
    issueId: created.issue.id,
    pipelineId: created.pipeline.id,
    pipelineVersion: created.pipeline.version,
    threadId: null,
    worktreeBranch: created.worktreeBranch,
    status: "running",
    currentStageId: null,
    createdAt: created.issue.createdAt,
  };
  const stages: ProjectedStage[] = created.pipeline.stages.map((stage) => ({
    stage,
    status: "pending",
    actions: stage.actions.map((action) => ({ action, status: "pending" })),
  }));
  let awaitingApproval: RunProjection["awaitingApproval"];
  let needsUserInT3: RunProjection["needsUserInT3"];
  let lastSummary: string | undefined;

  for (const event of events) {
    if (event.type === "thread.attached") run.threadId = event.threadId;
    if (event.type === "stage.started") {
      run.currentStageId = event.stageId;
      const stage = stages.find((item) => item.stage.id === event.stageId);
      if (stage) stage.status = "in_progress";
    }
    if (event.type === "stage.succeeded") {
      const stage = stages.find((item) => item.stage.id === event.stageId);
      if (stage) stage.status = "succeeded";
    }
    const stage =
      "stageId" in event
        ? stages.find((item) => item.stage.id === event.stageId)
        : undefined;
    const projected =
      stage && "actionId" in event
        ? stage.actions.find((item) => item.action.id === event.actionId)
        : undefined;
    if (projected && event.type === "action.started") {
      projected.status = "in_progress";
      awaitingApproval = undefined;
      needsUserInT3 = undefined;
    }
    if (projected && event.type === "action.succeeded") {
      projected.status = "succeeded";
      projected.summary = event.summary;
      if (event.summary) lastSummary = event.summary;
      awaitingApproval = undefined;
      needsUserInT3 = undefined;
    }
    if (projected && event.type === "action.failed") {
      projected.status = "failed";
      projected.reason = event.reason;
      if (stage) stage.status = "failed";
      awaitingApproval = undefined;
      needsUserInT3 = undefined;
    }
    if (projected && event.type === "action.needs_input") {
      projected.status = "needs_input";
      projected.summary = event.summary;
      projected.question = event.question;
      lastSummary = event.summary;
      needsUserInT3 = undefined;
    }
    if (event.type === "action.needs_user_in_t3") {
      if (projected) {
        projected.status = "needs_user_in_t3";
        projected.reason = event.reason;
      }
      needsUserInT3 = { actionId: event.actionId, reason: event.reason };
    }
    if (projected && event.type === "ship.task_progress")
      projected.tasks = event.tasks;
    if (event.type === "ship.passes_granted") {
      run.status = "running";
      run.currentStageId = event.stageId;
      const reopenedStage = stages.find(
        (item) => item.stage.id === event.stageId,
      );
      if (reopenedStage) {
        reopenedStage.status = "in_progress";
        const shipAction = reopenedStage.actions.find(
          (item) => item.action.id === event.actionId,
        );
        if (shipAction) shipAction.status = "in_progress";
      }
      needsUserInT3 = undefined;
    }
    if (projected && event.type === "ship.model_changed")
      (projected.modelChanges ??= []).push(event);
    if (
      event.type === "approval.approved" ||
      event.type === "approval.changes_requested"
    ) {
      awaitingApproval = undefined;
    }
    if (event.type === "run.succeeded") {
      run.status = "succeeded";
      needsUserInT3 = undefined;
    }
    if (event.type === "run.failed") {
      run.status = "failed";
      needsUserInT3 = undefined;
    }
    if (event.type === "run.stopped") {
      run.status = "stopped";
      needsUserInT3 = undefined;
    }
  }

  if (run.status === "running") {
    const lastEvent = events.at(-1);
    if (lastEvent?.type === "action.started") {
      const stage = stages.find((item) => item.stage.id === lastEvent.stageId);
      const action = stage?.actions.find(
        (item) => item.action.id === lastEvent.actionId,
      );
      if (action?.action.type === "approval") {
        const question = stage?.actions.find(
          (item) =>
            item.action.type === "agent-turn" && item.status === "needs_input",
        )?.question;
        awaitingApproval = {
          stageId: lastEvent.stageId,
          actionId: lastEvent.actionId,
          question,
        };
      }
    }
  }

  return {
    run,
    issue: created.issue,
    pipeline: created.pipeline,
    stages,
    events,
    awaitingApproval,
    needsUserInT3,
    lastSummary,
  };
}
