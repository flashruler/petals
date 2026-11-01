import {
  issueSchema,
  parsePetalsReply,
  pipelineDefinitionSchema,
  reviewDocumentMaxBytes,
  runEventSchema,
  type Action,
  type Attachment,
  type ApprovalAction,
  type Issue,
  type PipelineDefinition,
  type PendingReviewApproval,
  type Run,
  type RunEvent,
  type ShipRelayAction,
  type TaskProgress,
} from "@petals/contracts";
import { project } from "./project.js";
export { project } from "./project.js";
export type {
  ActionStatus,
  ProjectedAction,
  ProjectedStage,
  RunProjection,
  StageStatus,
} from "./project.js";

export type ModelSelection = {
  instanceId: string;
  model: string;
  options?: Array<{ id: string; value: string | boolean }>;
};
export type DeliveryReceipt = { runId: string; messageId?: string };
export type ThreadIdleState =
  { status: "idle" } | { status: "active"; runId: string };
export type DeliveryReconciliation =
  | { status: "found"; receipt: DeliveryReceipt }
  | { status: "not_found" }
  | { status: "ambiguous"; reason: string };
export type ThreadLookup =
  | { status: "found"; threadId: string; receipt: DeliveryReceipt }
  | { status: "not_found" }
  | { status: "ambiguous"; reason: string };

/** T3 has no send idempotency field; adapters persist this searchable marker in message text. */
export function deliveryMarker(deliveryKey: string) {
  return `<!-- petals-delivery:${encodeURIComponent(deliveryKey)} -->`;
}

export interface AgentRuntime {
  /** Prepend deliveryMarker(prompt, deliveryKey), launch one worktree, and return its exact first run identity. */
  launchRun(input: {
    projectId: string;
    branch: string;
    prompt: string;
    deliveryKey: string;
    modelSelection: ModelSelection;
    attachments?: Attachment[];
  }): Promise<{ threadId: string; receipt: DeliveryReceipt }>;
  /** Resolve the unique worktree branch and exact launch receipt. not_found requires an exhaustive search; incomplete results are ambiguous. */
  findThreadByBranch(projectId: string, branch: string): Promise<ThreadLookup>;
  /** Prepend deliveryMarker(text, deliveryKey) and return T3's runId/messageId receipt. */
  send(
    threadId: string,
    text: string,
    deliveryKey: string,
  ): Promise<DeliveryReceipt>;
  /** Search complete paginated user-message history; not_found requires all pages and a complete marker search. */
  reconcileSend(
    threadId: string,
    deliveryKey: string,
  ): Promise<DeliveryReconciliation>;
  /** Wait and read the exact run; do not substitute the thread's newest reply. */
  waitForTurn(
    threadId: string,
    runId: string,
  ): Promise<{
    runId: string;
    replyText: string;
    pendingRequest?: boolean;
    failed?: string;
  }>;
  /**
   * Optional bounded parent-activity poll. Report `active` only with the exact current
   * activeRunId, and `idle` only when no parent run is active; never infer idle from an
   * older completed run. The engine also checks activeChildren and repeats after a delay.
   */
  waitUntilThreadIdle?(
    threadId: string,
    timeoutMs: number,
  ): Promise<ThreadIdleState>;
  activeChildren(threadId: string): Promise<number>;
  configureModel(threadId: string, selection: ModelSelection): Promise<void>;
  readShipProgress(threadId: string): Promise<TaskProgress[]>;
  pickInstance(kind: "codex" | "claude", pickerPath: string): Promise<string>;
  /** Interrupts an active turn. The engine records a stop intent before calling this. */
  interrupt(threadId: string): Promise<void>;
  /** Best-effort local cleanup only; async cleanup is not awaited and must not stop T3 threads. */
  dispose?(): void | Promise<void>;
}

export interface EventStore {
  append(event: RunEvent): Promise<void>;
  list(runId: string): Promise<RunEvent[]>;
  /** Returns each nonterminal run's complete ordered event history. */
  incompleteRuns(): Promise<Array<{ runId: string; events: RunEvent[] }>>;
}

export interface Clock {
  now(): string;
  id(): string;
  sleep?(milliseconds: number): Promise<void>;
}

export interface EngineOptions {
  runtime: AgentRuntime;
  store: EventStore;
  clock: Clock;
  pipelines: PipelineDefinition[];
}

export type ApprovalDecision = {
  decision: "approve" | "changes_requested";
  comment: string;
  reviewedDocument?: {
    runId: string;
    stageId: string;
    actionId: string;
    documentId: string;
    revision: number;
  };
};

export class ApprovalReviewError extends Error {}
export class GrantPassesError extends Error {}
export type RunListener = (event: RunEvent) => void;
type EventData = RunEvent extends infer Event
  ? Event extends RunEvent
    ? Omit<Event, "runId" | "seq" | "at">
    : never
  : never;

function lastWhere<T>(
  items: T[],
  predicate: (item: T) => boolean,
): T | undefined {
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (item !== undefined && predicate(item)) return item;
  }
  return undefined;
}

type ApprovalEvent = Extract<
  RunEvent,
  { type: "approval.approved" | "approval.changes_requested" }
>;

function isApprovalEvent(event: RunEvent): event is ApprovalEvent {
  return (
    event.type === "approval.approved" ||
    event.type === "approval.changes_requested"
  );
}

class DeliveryNeedsUserError extends Error {}
class StoppedBeforeDeliveryError extends Error {}

function receiptKey(deliveryKey: string, receipt: DeliveryReceipt) {
  return `@receipt:${encodeURIComponent(deliveryKey)}:${encodeURIComponent(receipt.runId)}:${encodeURIComponent(receipt.messageId ?? "")}`;
}

function receiptFor(
  events: RunEvent[],
  deliveryKey: string,
): DeliveryReceipt | undefined {
  const prefix = `@receipt:${encodeURIComponent(deliveryKey)}:`;
  const event = lastWhere(
    events,
    (item) =>
      item.type === "action.started" && item.idempotencyKey.startsWith(prefix),
  );
  if (event?.type !== "action.started") return undefined;
  const parts = event.idempotencyKey.slice(prefix.length).split(":");
  if (parts.length !== 2) return undefined;
  try {
    const runId = decodeURIComponent(parts[0] ?? "");
    const messageId = decodeURIComponent(parts[1] ?? "");
    return runId ? { runId, ...(messageId ? { messageId } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

function operationStarts(events: RunEvent[], actionId: string) {
  return events.filter(
    (event) =>
      event.type === "action.started" &&
      event.actionId === actionId &&
      !event.idempotencyKey.startsWith("@receipt:"),
  );
}

/** Resolves the document, if any, produced by the agent turn behind the pending approval. */
export function pendingReviewDocument(
  events: RunEvent[],
): PendingReviewApproval | null {
  const projection = project(events);
  const pending = projection?.awaitingApproval;
  if (!projection || !pending) return null;
  const stage = projection.pipeline.stages.find(
    (item) => item.id === pending.stageId,
  );
  const approvalIndex = stage?.actions.findIndex(
    (item) => item.id === pending.actionId,
  ) ?? -1;
  const preceding = stage?.actions
    .slice(0, approvalIndex)
    .filter((item) => item.type === "agent-turn")
    .at(-1);
  const history = events.filter(
    (event): event is Extract<RunEvent, { type: "review.document.captured" | "review.document.rejected" }> =>
      (event.type === "review.document.captured" ||
        event.type === "review.document.rejected") &&
      event.stageId === pending.stageId &&
      event.actionId === preceding?.id,
  );
  const base = {
    stageId: pending.stageId,
    actionId: pending.actionId,
  };
  if (preceding?.type !== "agent-turn" || history.length === 0)
    return { ...base, documentRequired: false };

  const approvalStart = lastWhere(
    events,
    (event) =>
      event.type === "action.started" && event.actionId === pending.actionId,
  );
  const outcome = lastWhere(
    events,
    (event) =>
      event.seq < (approvalStart?.seq ?? Infinity) &&
      "actionId" in event &&
      event.actionId === preceding.id &&
      (event.type === "action.needs_input" ||
        event.type === "action.succeeded"),
  );
  const turnStart = outcome
    ? lastWhere(
        events,
        (event) =>
          event.type === "action.started" &&
          event.actionId === preceding.id &&
          !event.idempotencyKey.startsWith("@receipt:") &&
          event.seq < outcome.seq,
      )
    : undefined;
  const receipt =
    turnStart?.type === "action.started"
      ? lastWhere(
          events,
          (event) =>
            event.type === "action.started" &&
            event.actionId === preceding.id &&
            event.seq > turnStart.seq &&
            event.seq < (outcome?.seq ?? Infinity) &&
            event.idempotencyKey.startsWith(
              `@receipt:${encodeURIComponent(turnStart.idempotencyKey)}:`,
            ),
        )
      : undefined;
  let sourceOutputId: string | undefined;
  if (receipt?.type === "action.started" && turnStart?.type === "action.started") {
    const marker = `@receipt:${encodeURIComponent(turnStart.idempotencyKey)}:`;
    const identity = receipt.idempotencyKey.slice(marker.length).split(":");
    if (identity.length === 2) {
      try {
        const runId = decodeURIComponent(identity[0] ?? "");
        const messageId = decodeURIComponent(identity[1] ?? "");
        if (runId && messageId)
          sourceOutputId = `t3:${encodeURIComponent(runId)}:${encodeURIComponent(messageId)}`;
      } catch {
        // An invalid receipt cannot identify a current review document.
      }
    }
  }
  const currentOutput = sourceOutputId
    ? history.find((event) => event.sourceOutputId === sourceOutputId)
    : undefined;
  if (currentOutput?.type === "review.document.captured")
    return {
      ...base,
      documentRequired: true,
      document: {
        runId: projection.run.id,
        stageId: currentOutput.stageId,
        actionId: currentOutput.actionId,
        documentId: currentOutput.documentId,
        revision: currentOutput.revision,
      },
    };
  return {
    ...base,
    documentRequired: true,
    unavailableReason:
      currentOutput?.type === "review.document.rejected" ? "rejected" : "missing",
  };
}

export function createEngine({
  runtime,
  store,
  clock,
  pipelines,
}: EngineOptions) {
  const definitions = new Map(
    pipelines.map((pipeline) => {
      const validated = pipelineDefinitionSchema.parse(pipeline);
      return [validated.id, validated] as const;
    }),
  );
  const eventsByRun = new Map<string, RunEvent[]>();
  const active = new Map<string, Promise<void>>();
  const stopTasks = new Map<string, Promise<void>>();
  const stopRequests = new Map<string, Promise<void>>();
  const stopping = new Set<string>();
  const listeners = new Map<string, Set<RunListener>>();
  const approvals = new Map<string, (decision: ApprovalDecision) => void>();
  const submittingApprovals = new Set<string>();
  const appendQueues = new Map<string, Promise<void>>();
  const storeOperations = new Set<Promise<unknown>>();
  const idlePollMs = 250;
  const activeChildrenPollMs = 5_000;
  let detached = false;
  let resolveDetached!: () => void;
  let shutdownPromise: Promise<void> | undefined;
  const detachedSignal = new Promise<void>((resolve) => {
    resolveDetached = resolve;
  });
  const engineDetached = new Error("Engine has been shut down");
  const raceLocal = <T>(operation: Promise<T>): Promise<T> => {
    if (detached) return Promise.reject(engineDetached);
    return Promise.race([
      operation,
      detachedSignal.then(() => Promise.reject(engineDetached)),
    ]);
  };
  const awaitLocal = <T>(operation: () => Promise<T>): Promise<T> => {
    if (detached) return Promise.reject(engineDetached);
    try {
      return raceLocal(Promise.resolve(operation()));
    } catch (error) {
      return Promise.reject(error);
    }
  };
  const callStore = <T>(operation: () => Promise<T>): Promise<T> => {
    const call = Promise.resolve().then(() => {
      if (detached) throw engineDetached;
      return operation();
    });
    storeOperations.add(call);
    void call.then(
      () => storeOperations.delete(call),
      () => storeOperations.delete(call),
    );
    return raceLocal(call);
  };
  const sleep = (milliseconds: number) =>
    awaitLocal(() =>
      clock.sleep
        ? clock.sleep(milliseconds)
        : new Promise<void>((resolve) => setTimeout(resolve, milliseconds)),
    );

  const waitForStableThreadIdle = async (
    targetThread: string,
    onActive: (runId: string) => Promise<void>,
    onIdleCheck?: () => Promise<void>,
  ) => {
    // shortcut: Until the Task 6 adapter reports parent activity, pause instead of restoring while it may still run.
    if (!runtime.waitUntilThreadIdle)
      throw new DeliveryNeedsUserError(
        "The T3 adapter cannot verify that the parent thread and its children are idle; return-model restoration is blocked.",
      );
    let consecutiveIdle = 0;
    while (consecutiveIdle < 2) {
      const state = await awaitLocal(() =>
        runtime.waitUntilThreadIdle!(targetThread, idlePollMs),
      );
      if (state.status === "active") {
        consecutiveIdle = 0;
        await onActive(state.runId);
      } else if (state.status === "idle") {
        await onIdleCheck?.();
        const activeChildren = await awaitLocal(() =>
          runtime.activeChildren(targetThread),
        );
        consecutiveIdle = activeChildren === 0 ? consecutiveIdle + 1 : 0;
        if (activeChildren > 0) {
          await sleep(activeChildrenPollMs);
          continue;
        }
      } else {
        throw new DeliveryNeedsUserError(
          "The T3 adapter returned an unknown thread-idle state; return-model restoration is blocked.",
        );
      }
      if (consecutiveIdle < 2) await sleep(idlePollMs);
    }
  };

  const events = async (runId: string) => {
    let cached = eventsByRun.get(runId);
    if (!cached) {
      cached = (await callStore(() => store.list(runId))).map((event) =>
        runEventSchema.parse(event),
      );
      eventsByRun.set(runId, cached);
    }
    return cached;
  };

  const append = async (
    runId: string,
    data: EventData,
    validate?: (current: RunEvent[]) => void,
  ) => {
    const prior = (appendQueues.get(runId) ?? Promise.resolve()).catch(
      () => {},
    );
    let result!: RunEvent;
    const next = prior.then(async () => {
      if (detached) throw engineDetached;
      const current = await events(runId);
      if (detached) throw engineDetached;
      validate?.(current);
      const lifecycle = lastWhere(
        current,
        (event) =>
          event.type === "run.succeeded" ||
          event.type === "run.failed" ||
          event.type === "run.stopped" ||
          event.type === "ship.passes_granted",
      );
      if (
        current.some(
          (event) =>
            event.type === "run.succeeded" ||
            event.type === "run.failed" ||
            event.type === "run.stopped",
        ) &&
        lifecycle?.type !== "ship.passes_granted" &&
        !(data.type === "ship.passes_granted" && lifecycle?.type === "run.succeeded")
      ) {
        throw new Error(`Run ${runId} is already terminal`);
      }
      result = runEventSchema.parse({
        ...data,
        runId,
        seq: current.length + 1,
        at: clock.now(),
      });
      await callStore(() => store.append(result));
      if (detached) throw engineDetached;
      current.push(result);
      for (const listener of listeners.get(runId) ?? []) {
        try {
          listener(result);
        } catch {
          /* Subscribers cannot interrupt a durable run. */
        }
      }
    });
    appendQueues.set(
      runId,
      next.catch(() => undefined),
    );
    await raceLocal(next);
    return result;
  };

  const recordShipModelChange = (
    runId: string,
    stageId: string,
    actionId: string,
    phase: "ship" | "return",
    selection: ModelSelection,
  ) =>
    append(runId, {
      type: "ship.model_changed",
      stageId,
      actionId,
      phase,
      instanceId: selection.instanceId,
      model: selection.model,
      ...(selection.options ? { modelOptions: selection.options } : {}),
    });

  const projectedRun = async (runId: string): Promise<Run | null> =>
    project(await events(runId))?.run ?? null;
  const threadId = async (runId: string) =>
    project(await events(runId))?.run.threadId ?? null;
  const alreadyStopped = async (runId: string) =>
    (await projectedRun(runId))?.status === "stopped";
  const isStopping = (runId: string) => stopping.has(runId);
  const key = (
    runId: string,
    stageId: string,
    actionId: string,
    suffix: string,
  ) => `${runId}:${stageId}:${actionId}:${suffix}`;

  const recordReceipt = async (
    runId: string,
    stageId: string,
    actionId: string,
    deliveryKey: string,
    receipt: DeliveryReceipt,
  ) => {
    if (receiptFor(await events(runId), deliveryKey)) return;
    // Task 3 has no receipt event, so retain T3's runId/messageId in the existing validated event metadata.
    await append(runId, {
      type: "action.started",
      stageId,
      actionId,
      idempotencyKey: receiptKey(deliveryKey, receipt),
    });
  };

  const captureReviewDocument = async (
    runId: string,
    stageId: string,
    action: Extract<Action, { type: "agent-turn" }>,
    receipt: DeliveryReceipt,
    markdown: string,
  ) => {
    const content = markdown.trim();
    if (!content) return;
    const sourceOutputId = [
      "t3",
      encodeURIComponent(receipt.runId),
      encodeURIComponent(receipt.messageId ?? ""),
    ].join(":");
    const current = await events(runId);
    if (
      current.some(
        (event) =>
          (event.type === "review.document.captured" ||
            event.type === "review.document.rejected") &&
          event.sourceOutputId === sourceOutputId,
      )
    )
      return;
    if (new TextEncoder().encode(content).byteLength > reviewDocumentMaxBytes) {
      await append(runId, {
        type: "review.document.rejected",
        sourceOutputId,
        stageId,
        actionId: action.id,
        reason: "too_large",
      });
      return;
    }

    const revisions = current.filter(
      (event) =>
        event.type === "review.document.captured" &&
        event.stageId === stageId &&
        event.actionId === action.id,
    );
    const heading = /^#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(content)?.[1];
    const title = (heading?.trim() || action.name).slice(0, 200).trim();
    await append(runId, {
      type: "review.document.captured",
      documentId: [
        "review",
        encodeURIComponent(stageId),
        encodeURIComponent(action.id),
        encodeURIComponent(sourceOutputId),
      ].join(":"),
      sourceOutputId,
      stageId,
      actionId: action.id,
      title,
      revision: revisions.length + 1,
      markdown: content,
    });
  };

  const sendDelivery = async (
    runId: string,
    stageId: string,
    actionId: string,
    targetThread: string,
    text: string,
    deliveryKey: string,
    fresh: boolean,
  ): Promise<DeliveryReceipt> => {
    const current = await events(runId);
    const saved = receiptFor(current, deliveryKey);
    if (saved) {
      if (!saved.messageId)
        throw new DeliveryNeedsUserError(
          `Delivery ${deliveryKey} has a run receipt but no messageId.`,
        );
      return saved;
    }
    const started = operationStarts(current, actionId).some(
      (event) =>
        event.type === "action.started" && event.idempotencyKey === deliveryKey,
    );
    if (!started)
      await append(runId, {
        type: "action.started",
        stageId,
        actionId,
        idempotencyKey: deliveryKey,
      });
    if (!fresh) {
      let reconciliation: DeliveryReconciliation;
      try {
        reconciliation = await awaitLocal(() =>
          runtime.reconcileSend(targetThread, deliveryKey),
        );
      } catch (error) {
        throw new DeliveryNeedsUserError(
          `Could not reconcile delivery ${deliveryKey}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (reconciliation.status === "found") {
        if (!reconciliation.receipt.messageId)
          throw new DeliveryNeedsUserError(
            `Reconciled delivery ${deliveryKey} has no messageId.`,
          );
        await recordReceipt(
          runId,
          stageId,
          actionId,
          deliveryKey,
          reconciliation.receipt,
        );
        return reconciliation.receipt;
      }
      if (reconciliation.status === "ambiguous")
        throw new DeliveryNeedsUserError(reconciliation.reason);
    }
    if (isStopping(runId))
      throw new StoppedBeforeDeliveryError("Run stopped before T3 send.");
    let receipt: DeliveryReceipt;
    try {
      receipt = await awaitLocal(() =>
        runtime.send(targetThread, text, deliveryKey),
      );
    } catch (error) {
      throw new DeliveryNeedsUserError(
        `Send delivery is uncertain and needs reconciliation: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!receipt.runId || !receipt.messageId)
      throw new DeliveryNeedsUserError(
        "T3 accepted a send without a complete run/message receipt.",
      );
    await recordReceipt(runId, stageId, actionId, deliveryKey, receipt);
    return receipt;
  };

  const ensureThread = async (
    runId: string,
    projectId: string,
    branch: string,
    prompt: string,
    stageId: string,
    actionId: string,
    deliveryKey: string,
    launchModel: string,
    instancePicker: string,
    modelSelection: ModelSelection | undefined,
    attachments: Attachment[] | undefined,
  ) => {
    const existing = await threadId(runId);
    if (existing) return existing;
    const found = await awaitLocal(() =>
      runtime.findThreadByBranch(projectId, branch),
    );
    if (found.status === "ambiguous")
      throw new DeliveryNeedsUserError(found.reason);
    if (found.status === "found") {
      await recordReceipt(runId, stageId, actionId, deliveryKey, found.receipt);
      await append(runId, {
        type: "thread.attached",
        threadId: found.threadId,
      });
      if (isStopping(runId))
        throw new Error("Run stopped after thread recovery");
      return found.threadId;
    }
    if (isStopping(runId)) throw new Error("Run stopped before launch");
    const selection =
      modelSelection ?? {
        instanceId: await awaitLocal(() =>
          runtime.pickInstance("claude", instancePicker),
        ),
        model: launchModel,
      };
    if (isStopping(runId)) throw new Error("Run stopped before launch");
    let launched: Awaited<ReturnType<AgentRuntime["launchRun"]>>;
    try {
      launched = await awaitLocal(() =>
        runtime.launchRun({
          projectId,
          branch,
          prompt,
          deliveryKey,
          modelSelection: selection,
          ...(attachments?.length ? { attachments } : {}),
        }),
      );
    } catch (error) {
      throw new DeliveryNeedsUserError(
        `Launch delivery is uncertain; reconcile worktree branch ${branch}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!launched.receipt?.runId)
      throw new DeliveryNeedsUserError("T3 launch returned no run identity.");
    await recordReceipt(
      runId,
      stageId,
      actionId,
      deliveryKey,
      launched.receipt,
    );
    await append(runId, {
      type: "thread.attached",
      threadId: launched.threadId,
    });
    if (isStopping(runId)) throw new Error("Run stopped after thread launch");
    return launched.threadId;
  };

  const attemptOutcome = (runId: string, actionId: string) => {
    const current = eventsByRun.get(runId) ?? [];
    const start = lastWhere(operationStarts(current, actionId), () => true);
    if (!start) return { start: undefined, outcome: undefined };
    const outcome = current.find(
      (event) =>
        event.seq > start.seq &&
        "actionId" in event &&
        event.actionId === actionId &&
        [
          "action.succeeded",
          "action.failed",
          "action.needs_input",
          "action.needs_user_in_t3",
        ].includes(event.type),
    );
    return { start, outcome };
  };

  const performAgentTurn = async (
    runId: string,
    issue: Issue,
    branch: string,
    stageId: string,
    action: Extract<Action, { type: "agent-turn" }>,
    text?: string,
  ): Promise<{
    status: "done" | "needs_input";
    summary?: string;
    question?: string;
  }> => {
    if (isStopping(runId)) throw new Error("Run stopped");
    const currentEvents = await events(runId);
    if (isStopping(runId)) throw new Error("Run stopped");
    const { start, outcome } = attemptOutcome(runId, action.id);
    if (!text && outcome?.type === "action.succeeded")
      return { status: "done", summary: outcome.summary };
    if (!text && outcome?.type === "action.needs_input")
      return {
        status: "needs_input",
        summary: outcome.summary,
        question: outcome.question,
      };
    if (outcome?.type === "action.failed") throw new Error(outcome.reason);
    if (outcome?.type === "action.needs_user_in_t3") {
      // A pending T3 request is resumed by waiting; it is never sent a second time.
    }

    const starts = operationStarts(currentEvents, action.id);
    const attempt = starts.length + (start && !outcome && text ? 1 : 0);
    const actionStart = start?.type === "action.started" ? start : undefined;
    const priorOutcome = actionStart
      ? lastWhere(
          currentEvents,
          (event) =>
            event.seq < actionStart.seq &&
            "actionId" in event &&
            event.actionId === action.id &&
            [
              "action.succeeded",
              "action.failed",
              "action.needs_input",
              "action.needs_user_in_t3",
            ].includes(event.type),
        )
      : undefined;
    const decision =
      actionStart && text === undefined
        ? lastWhere(
            currentEvents.filter(isApprovalEvent),
            (event) =>
              event.seq < actionStart.seq &&
              event.stageId === stageId &&
              (priorOutcome === undefined || event.seq > priorOutcome.seq),
          )
        : undefined;
    let resumedText: string | undefined;
    if (decision) {
      const storedPipeline = project(currentEvents)?.pipeline;
      const approval = storedPipeline?.stages
        .find((stage) => stage.id === stageId)
        ?.actions.find((candidate) => candidate.id === decision.actionId);
      if (approval?.type !== "approval")
        throw new DeliveryNeedsUserError(
          `Cannot reconstruct the approved reply before turn ${decision.seq}.`,
        );
      resumedText = render(
        decision.type === "approval.approved"
          ? approval.sendOnApprove
          : approval.sendOnChanges,
        issue,
        decision.comment,
      );
    }
    const prompt = text ?? resumedText ?? render(action.prompt, issue, "");
    const fresh =
      !start ||
      (text !== undefined &&
        outcome !== undefined &&
        outcome.type !== "action.needs_user_in_t3");
    let idempotencyKey: string;
    if (fresh) {
      if (isStopping(runId)) throw new Error("Run stopped");
      const count = starts.length;
      idempotencyKey = key(runId, stageId, action.id, `turn-${count + 1}`);
      await append(runId, {
        type: "action.started",
        stageId,
        actionId: action.id,
        idempotencyKey,
      });
    } else {
      idempotencyKey =
        start?.type === "action.started"
          ? start.idempotencyKey
          : key(runId, stageId, action.id, `turn-${attempt}`);
    }

    const { run, pipeline } = project(await events(runId))!;
    const launchModel = pipeline.config.launchModel;
    const instancePicker = pipeline.config.instancePicker;
    const targetThread = await ensureThread(
      runId,
      issue.projectId,
      branch,
      prompt,
      stageId,
      action.id,
      idempotencyKey,
      typeof launchModel === "string" && launchModel.length > 0
        ? launchModel
        : "claude-opus-5-5",
      typeof instancePicker === "string" && instancePicker.length > 0
        ? instancePicker
        : "~/.claude_work/skills/ship-plan/pick-account.sh",
      issue.modelSelection,
      issue.attachments,
    );
    if (isStopping(runId)) throw new Error("Run stopped");
    let receipt = receiptFor(await events(runId), idempotencyKey);
    if (!receipt)
      receipt = await sendDelivery(
        runId,
        stageId,
        action.id,
        targetThread,
        prompt,
        idempotencyKey,
        fresh && Boolean(run.threadId),
      );
    if (isStopping(runId)) throw new Error("Run stopped");
    if (!receipt.runId)
      throw new DeliveryNeedsUserError(
        "No exact T3 run identity is recorded for this turn.",
      );

    while (!isStopping(runId)) {
      const result = await awaitLocal(() =>
        runtime.waitForTurn(targetThread, receipt.runId),
      );
      if (result.runId !== receipt.runId)
        throw new DeliveryNeedsUserError(
          `T3 returned run ${result.runId} while waiting for exact run ${receipt.runId}.`,
        );
      if (isStopping(runId)) throw new Error("Run stopped");
      if (result.pendingRequest) {
        const latest = (await events(runId)).at(-1);
        if (
          latest?.type !== "action.needs_user_in_t3" ||
          latest.actionId !== action.id
        ) {
          await append(runId, {
            type: "action.needs_user_in_t3",
            stageId,
            actionId: action.id,
            reason: "T3 is waiting for a request to be resolved.",
          });
        }
        await sleep(idlePollMs);
        continue;
      }
      if (result.failed) throw new Error(result.failed);
      const parsedReply = parsePetalsReply(result.replyText);
      const verdict = parsedReply?.result;
      if (!verdict) throw new Error("turn ended without a petals result");
      if (verdict.status === "failed")
        throw new Error(verdict.summary || "Agent turn failed");
      if (
        parsedReply &&
        (verdict.status === "done" || verdict.status === "needs_input")
      )
        await captureReviewDocument(
          runId,
          stageId,
          action,
          receipt,
          parsedReply.markdown,
        );
      if (verdict.status === "needs_input") {
        await append(runId, {
          type: "action.needs_input",
          stageId,
          actionId: action.id,
          summary: verdict.summary,
          ...(verdict.question ? { question: verdict.question } : {}),
        });
        return {
          status: "needs_input",
          summary: verdict.summary,
          question: verdict.question,
        };
      }
      await append(runId, {
        type: "action.succeeded",
        stageId,
        actionId: action.id,
        summary: verdict.summary,
      });
      return { status: "done", summary: verdict.summary };
    }
    throw new Error("Run stopped");
  };

  const approvalDecision = async (
    runId: string,
    actionId: string,
    startSeq: number,
  ) => {
    const history = await events(runId);
    if (isStopping(runId)) throw new Error("Run stopped");
    const prior = history.find(
      (event) =>
        event.seq > startSeq &&
        (event.type === "approval.approved" ||
          event.type === "approval.changes_requested") &&
        event.actionId === actionId,
    );
    if (prior?.type === "approval.approved")
      return { decision: "approve", comment: prior.comment };
    if (prior?.type === "approval.changes_requested")
      return { decision: "changes_requested", comment: prior.comment };
    return awaitLocal(
      () =>
        new Promise<ApprovalDecision>((resolve) =>
          approvals.set(`${runId}:${actionId}`, resolve),
        ),
    );
  };

  const runApproval = async (
    runId: string,
    issue: Issue,
    branch: string,
    stageId: string,
    actions: Action[],
    action: ApprovalAction,
  ) => {
    const precedingAction = lastWhere(
      actions
        .slice(
          0,
          actions.findIndex((item) => item.id === action.id),
        )
        .filter((item) => item.type === "agent-turn"),
      () => true,
    );
    const preceding =
      precedingAction?.type === "agent-turn" ? precedingAction : undefined;
    if (!preceding)
      throw new Error(
        `Approval ${action.id} has no preceding agent-turn in its stage`,
      );
    let cycle = (await events(runId)).filter(
      (event) =>
        event.type === "action.started" && event.actionId === action.id,
    ).length;
    while (!isStopping(runId)) {
      const current = await events(runId);
      if (isStopping(runId)) throw new Error("Run stopped");
      const lastStart = lastWhere(
        current,
        (event) =>
          event.type === "action.started" && event.actionId === action.id,
      );
      const start =
        lastStart ??
        (await append(runId, {
          type: "action.started",
          stageId,
          actionId: action.id,
          idempotencyKey: key(runId, stageId, action.id, `approval-${++cycle}`),
        }));
      if (start.type !== "action.started")
        throw new Error("Invalid approval state");
      const decision = await approvalDecision(runId, action.id, start.seq);
      if (isStopping(runId)) throw new Error("Run stopped");
      const decisionEvent =
        decision.decision === "approve"
          ? "approval.approved"
          : "approval.changes_requested";
      const existing = (await events(runId)).find(
        (event) =>
          event.seq > start.seq &&
          (event.type === "approval.approved" ||
            event.type === "approval.changes_requested") &&
          event.actionId === action.id,
      );
      if (!existing)
        await append(runId, {
          type: decisionEvent,
          stageId,
          actionId: action.id,
          comment: decision.comment,
        });
      if (isStopping(runId)) throw new Error("Run stopped");
      const sendText = render(
        decision.decision === "approve"
          ? action.sendOnApprove
          : action.sendOnChanges,
        issue,
        decision.comment,
      );
      const decisionRecord = (await events(runId)).find(
        (event) =>
          event.seq > start.seq &&
          (event.type === "approval.approved" ||
            event.type === "approval.changes_requested") &&
          event.actionId === action.id,
      )!;
      const turnOutcome = lastWhere(
        await events(runId),
        (event) =>
          event.seq > decisionRecord.seq &&
          "actionId" in event &&
          event.actionId === preceding.id &&
          ["action.succeeded", "action.failed", "action.needs_input"].includes(
            event.type,
          ),
      );
      let result: {
        status: "done" | "needs_input";
        summary?: string;
        question?: string;
      };
      if (turnOutcome?.type === "action.failed")
        throw new Error(turnOutcome.reason);
      if (turnOutcome?.type === "action.succeeded")
        result = { status: "done", summary: turnOutcome.summary };
      else if (turnOutcome?.type === "action.needs_input")
        result = {
          status: "needs_input",
          summary: turnOutcome.summary,
          question: turnOutcome.question,
        };
      else
        result = await performAgentTurn(
          runId,
          issue,
          branch,
          stageId,
          preceding,
          sendText,
        );
      if (isStopping(runId)) throw new Error("Run stopped");
      if (decision.decision === "changes_requested") {
        cycle++;
        await append(runId, {
          type: "action.started",
          stageId,
          actionId: action.id,
          idempotencyKey: key(runId, stageId, action.id, `approval-${cycle}`),
        });
        continue;
      }
      const hasNextApproval = actions
        .slice(actions.findIndex((item) => item.id === action.id) + 1)
        .some((item) => item.type === "approval");
      if (result.status === "needs_input" && !hasNextApproval)
        throw new Error(
          "turn requested input without a following approval action",
        );
      if (isStopping(runId)) throw new Error("Run stopped");
      await append(runId, {
        type: "action.succeeded",
        stageId,
        actionId: action.id,
        summary: result.summary,
      });
      return;
    }
    throw new Error("Run stopped");
  };

  const runShip = async (
    runId: string,
    issue: Issue,
    stageId: string,
    action: ShipRelayAction,
  ) => {
    const snapshot = project(await events(runId))!;
    const configuredAction = definitions
      .get(snapshot.pipeline.id)
      ?.stages.flatMap((stage) => stage.actions)
      .find((candidate) => candidate.id === action.id);
    if (configuredAction?.type !== "ship-relay")
      throw new Error(
        `Ship action ${action.id} is absent from the registered pipeline definition`,
      );
    const current = await events(runId);
    const grants = current.filter(
      (event) => event.type === "ship.passes_granted",
    );
    const round = grants.length;
    const suffix = (name: string) =>
      round === 0 ? name : `${name}:round-${round}`;
    const roundGrant = grants.at(-1);
    const shipKey = key(
      runId,
      stageId,
      action.id,
      suffix("configure-ship"),
    );
    const roundShipKey = key(runId, stageId, action.id, suffix("ship"));
    let shipModelMayBeConfigured = operationStarts(current, action.id).some(
      (event) =>
        event.type === "action.started" && event.idempotencyKey === shipKey,
    );
    const shipStarted = operationStarts(current, action.id).some(
      (event) =>
        event.type === "action.started" &&
        event.idempotencyKey === roundShipKey,
    );
    if (
      (round === 0 && operationStarts(current, action.id).length === 0) ||
      (round > 0 && !shipStarted)
    ) {
      await append(runId, {
        type: "action.started",
        stageId,
        actionId: action.id,
        idempotencyKey: roundShipKey,
      });
    }
    const thread = await threadId(runId);
    if (!thread) throw new Error("Ship relay has no thread attached");
    let failure: unknown;
    let restorationFailure: unknown;
    let restorationSafe = true;
    const publishProgress = async () => {
      const tasks = await awaitLocal(() => runtime.readShipProgress(thread));
      const latest = lastWhere(
        await events(runId),
        (event) => event.type === "ship.task_progress",
      );
      if (
        JSON.stringify(tasks) !==
        JSON.stringify(
          latest?.type === "ship.task_progress" ? latest.tasks : undefined,
        )
      )
        await append(runId, {
          type: "ship.task_progress",
          stageId,
          actionId: action.id,
          tasks,
        });
    };
    const waitForParentRun = async (runIdentity: string) => {
      while (!isStopping(runId)) {
        const result = await awaitLocal(() =>
          runtime.waitForTurn(thread, runIdentity),
        );
        if (result.runId !== runIdentity)
          throw new DeliveryNeedsUserError(
            `T3 returned run ${result.runId} while waiting for exact ship run ${runIdentity}.`,
          );
        if (isStopping(runId)) return;
        if (result.pendingRequest) {
          const latest = (await events(runId)).at(-1);
          if (
            latest?.type !== "action.needs_user_in_t3" ||
            latest.actionId !== action.id
          ) {
            await append(runId, {
              type: "action.needs_user_in_t3",
              stageId,
              actionId: action.id,
              reason: "T3 is waiting for a request to be resolved.",
            });
          }
          await sleep(idlePollMs);
          continue;
        }
        if (result.failed) failure ??= new Error(result.failed);
        return;
      }
    };
    try {
      if (isStopping(runId)) throw new Error("Run stopped");
      const shipInstance = await awaitLocal(() =>
        runtime.pickInstance("codex", configuredAction.instancePicker),
      );
      if (isStopping(runId)) throw new Error("Run stopped");
      if (!shipModelMayBeConfigured)
        await append(runId, {
          type: "action.started",
          stageId,
          actionId: action.id,
          idempotencyKey: shipKey,
        });
      shipModelMayBeConfigured = true;
      if (isStopping(runId)) throw new Error("Run stopped");
      const shipSelection: ModelSelection = {
        instanceId: shipInstance,
        model: configuredAction.shipModel,
        ...(configuredAction.shipModelOptions
          ? { options: configuredAction.shipModelOptions }
          : {}),
      };
      await awaitLocal(() => runtime.configureModel(thread, shipSelection));
      await recordShipModelChange(
        runId,
        stageId,
        action.id,
        "ship",
        shipSelection,
      );
      if (isStopping(runId)) throw new Error("Run stopped");

      const sentKey = key(
        runId,
        stageId,
        action.id,
        suffix("send-ship-prompt"),
      );
      const intentExists = operationStarts(await events(runId), action.id).some(
        (event) =>
          event.type === "action.started" && event.idempotencyKey === sentKey,
      );
      restorationSafe = false;
      const receipt = await sendDelivery(
        runId,
        stageId,
        action.id,
        thread,
        round === 0
          ? render(action.prompt, issue, "")
          : `Continue the $three-pass-orchestrator run for the plan above. The user granted Task ${roundGrant!.task} ${roundGrant!.passes} more implementation passes, so its budget is now ${roundGrant!.budget}. Update its progress line to "pass P of ${roundGrant!.budget}", resume Task ${roundGrant!.task} with its same implementer and reviewer, run any dependent tasks that were skipped because of it, then redo the runtime verification, holistic, security, and final reviews for the changed work.`,
        sentKey,
        !intentExists,
      );
      try {
        await waitForParentRun(receipt.runId);
      } catch (error) {
        if (error instanceof DeliveryNeedsUserError) throw error;
        failure ??= error;
      }
      await waitForStableThreadIdle(
        thread,
        async (activeRunId) => {
          if (isStopping(runId)) {
            await awaitLocal(() => runtime.interrupt(thread));
            return;
          }
          try {
            await waitForParentRun(activeRunId);
          } catch (error) {
            if (error instanceof DeliveryNeedsUserError) throw error;
            failure ??= error;
          }
        },
        publishProgress,
      );
      restorationSafe = true;
      await publishProgress();
      if (isStopping(runId)) failure ??= new Error("Run stopped");
    } catch (error) {
      if (error instanceof StoppedBeforeDeliveryError) {
        restorationSafe = true;
        failure ??= new Error("Run stopped");
      } else if (!restorationSafe) {
        const reason = error instanceof Error ? error.message : String(error);
        failure =
          error instanceof DeliveryNeedsUserError &&
          reason.includes("return-model restoration is blocked")
            ? error
            : new DeliveryNeedsUserError(
                `Thread idleness could not be verified (${reason}). Return-model restoration is blocked.`,
              );
      } else {
        failure ??= error;
      }
    } finally {
      if (restorationSafe && shipModelMayBeConfigured) {
        try {
          const returnKey = key(
            runId,
            stageId,
            action.id,
            suffix("configure-return"),
          );
          await append(runId, {
            type: "action.started",
            stageId,
            actionId: action.id,
            idempotencyKey: returnKey,
          });
          const returnInstance = await awaitLocal(() =>
            runtime.pickInstance("claude", configuredAction.instancePicker),
          );
          const returnSelection: ModelSelection = {
            instanceId: returnInstance,
            model: configuredAction.returnModel,
            ...(configuredAction.returnModelOptions
              ? { options: configuredAction.returnModelOptions }
              : {}),
          };
          await awaitLocal(() =>
            runtime.configureModel(thread, returnSelection),
          );
          await recordShipModelChange(
            runId,
            stageId,
            action.id,
            "return",
            returnSelection,
          );
        } catch (error) {
          restorationFailure = error;
          failure ??= error;
        }
      }
    }
    if (restorationFailure && isStopping(runId)) {
      await append(runId, {
        type: "action.failed",
        stageId,
        actionId: action.id,
        reason: `Failed to restore the return model: ${restorationFailure instanceof Error ? restorationFailure.message : String(restorationFailure)}`,
      });
    }
    if (failure) throw failure;
    await append(runId, {
      type: "action.succeeded",
      stageId,
      actionId: action.id,
      summary: "Ship relay completed.",
    });
  };

  const stopNeedsUser = async (
    runId: string,
    stageId: string,
    actionId: string,
    reason: string,
  ) => {
    if (detached) return;
    try {
      await append(runId, {
        type: "action.needs_user_in_t3",
        stageId,
        actionId,
        reason,
      });
    } catch {
      // A detached engine or unavailable store cannot record this recovery failure.
    }
  };

  const recoverStop = async (runId: string, alreadyInterrupted: boolean) => {
    const initial = project(await events(runId));
    if (!initial || initial.run.status !== "running") return;
    const stageId = initial.run.currentStageId ?? "__engine__";
    const stopStart = lastWhere(
      initial.events,
      (event) =>
        event.type === "action.started" && event.actionId === "__stop__",
    );
    const stopKey =
      stopStart?.type === "action.started"
        ? stopStart.idempotencyKey
        : key(runId, stageId, "__stop__", "interrupt");
    let thread = initial.run.threadId;

    if (thread && !alreadyInterrupted) {
      try {
        await awaitLocal(() => runtime.interrupt(thread!));
      } catch (error) {
        if (detached) return;
        await stopNeedsUser(
          runId,
          stageId,
          "__stop__",
          `Could not interrupt T3 thread: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
    }

    await active.get(runId);
    if (detached) return;
    const afterActive = project(await events(runId));
    if (!afterActive || afterActive.run.status !== "running") return;
    thread = afterActive.run.threadId;

    if (!thread) {
      let lookup: ThreadLookup;
      try {
        lookup = await awaitLocal(() =>
          runtime.findThreadByBranch(
            afterActive.issue.projectId,
            afterActive.run.worktreeBranch,
          ),
        );
      } catch (error) {
        if (detached) return;
        await stopNeedsUser(
          runId,
          stageId,
          "__stop__",
          `Could not reconcile the stopped launch: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }
      if (lookup.status === "ambiguous") {
        await stopNeedsUser(
          runId,
          stageId,
          "__stop__",
          `Stop is waiting for launch reconciliation: ${lookup.reason}`,
        );
        return;
      }
      if (lookup.status === "not_found") {
        await append(runId, { type: "run.stopped" });
        return;
      }
      thread = lookup.threadId;
      await recordReceipt(runId, stageId, "__stop__", stopKey, lookup.receipt);
      await append(runId, { type: "thread.attached", threadId: thread });
    }

    const interruptKey = key(
      runId,
      stageId,
      "__stop__",
      "interrupt-after-active",
    );
    if (
      !operationStarts(await events(runId), "__stop__").some(
        (event) =>
          event.type === "action.started" &&
          event.idempotencyKey === interruptKey,
      )
    )
      await append(runId, {
        type: "action.started",
        stageId,
        actionId: "__stop__",
        idempotencyKey: interruptKey,
      });
    try {
      await awaitLocal(() => runtime.interrupt(thread!));
    } catch (error) {
      if (detached) return;
      await stopNeedsUser(
        runId,
        stageId,
        "__stop__",
        `Could not interrupt T3 thread after active work: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }

    let history = await events(runId);
    const blocked = history.find(
      (event) =>
        event.type === "action.needs_user_in_t3" &&
        event.reason.includes("return-model restoration is blocked"),
    );
    if (blocked) return;

    const shipStage = afterActive.pipeline.stages.find(
      (stage) => stage.id === afterActive.run.currentStageId,
    );
    const ship = shipStage?.actions.find(
      (action): action is ShipRelayAction => action.type === "ship-relay",
    );
    if (ship) {
      const currentDefinition = definitions
        .get(afterActive.pipeline.id)
        ?.stages.flatMap((stage) => stage.actions)
        .find((action) => action.id === ship.id);
      if (currentDefinition?.type !== "ship-relay") {
        await stopNeedsUser(
          runId,
          stageId,
          ship.id,
          "The registered pipeline has no matching ship action; return-model restoration is blocked.",
        );
        return;
      }
      try {
        await waitForStableThreadIdle(thread, async () => {
          await awaitLocal(() => runtime.interrupt(thread!));
        });
      } catch (error) {
        if (detached) return;
        await stopNeedsUser(
          runId,
          stageId,
          ship.id,
          `Stop could not verify whole-thread idleness; return-model restoration is blocked: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
      }

      history = await events(runId);
      const grants = history.filter(
        (event) => event.type === "ship.passes_granted",
      );
      const round = grants.length;
      const latestGrant = grants.at(-1);
      const currentRoundEvents = latestGrant
        ? history.slice(history.indexOf(latestGrant) + 1)
        : history;
      const roundKey = (name: string) =>
        key(
          runId,
          stageId,
          ship.id,
          round === 0 ? name : `${name}:round-${round}`,
        );
      const shipConfigured = currentRoundEvents.some(
        (event) =>
          (event.type === "action.started" &&
            event.actionId === ship.id &&
            event.idempotencyKey === roundKey("configure-ship")) ||
          (event.type === "ship.model_changed" &&
            event.actionId === ship.id &&
            event.phase === "ship"),
      );
      const returnRecorded = currentRoundEvents.some(
        (event) =>
          event.type === "ship.model_changed" &&
          event.actionId === ship.id &&
          event.phase === "return",
      );
      if (shipConfigured && !returnRecorded) {
        const returnKey = key(
          runId,
          stageId,
          ship.id,
          "configure-return-after-stop",
        );
        if (
          !operationStarts(history, ship.id).some(
            (event) =>
              event.type === "action.started" &&
              event.idempotencyKey === returnKey,
          )
        )
          await append(runId, {
            type: "action.started",
            stageId,
            actionId: ship.id,
            idempotencyKey: returnKey,
          });
        try {
          const returnInstance = await awaitLocal(() =>
            runtime.pickInstance("claude", currentDefinition.instancePicker),
          );
          const returnSelection: ModelSelection = {
            instanceId: returnInstance,
            model: currentDefinition.returnModel,
            ...(currentDefinition.returnModelOptions
              ? { options: currentDefinition.returnModelOptions }
              : {}),
          };
          await awaitLocal(() =>
            runtime.configureModel(thread!, returnSelection),
          );
          await recordShipModelChange(
            runId,
            stageId,
            ship.id,
            "return",
            returnSelection,
          );
        } catch (error) {
          if (detached) return;
          await stopNeedsUser(
            runId,
            stageId,
            ship.id,
            `Could not restore the return model after stop: ${error instanceof Error ? error.message : String(error)}`,
          );
          return;
        }
      }
    }

    history = await events(runId);
    if (
      history.some(
        (event) =>
          event.type === "action.needs_user_in_t3" &&
          event.reason.includes("return-model restoration is blocked"),
      )
    )
      return;
    await append(runId, { type: "run.stopped" });
  };

  const scheduleStopRecovery = (runId: string, alreadyInterrupted: boolean) => {
    if (detached || stopTasks.has(runId)) return;
    stopping.add(runId);
    const task = recoverStop(runId, alreadyInterrupted)
      .catch(async (error: unknown) => {
        if (detached || error === engineDetached) return;
        const projection = project(eventsByRun.get(runId) ?? []);
        await stopNeedsUser(
          runId,
          projection?.run.currentStageId ?? "__engine__",
          "__stop__",
          `Stop recovery failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        stopTasks.delete(runId);
        stopping.delete(runId);
      });
    stopTasks.set(runId, task);
  };

  const fail = async (
    runId: string,
    stageId: string,
    action: Action,
    error: unknown,
  ) => {
    const reason = error instanceof Error ? error.message : String(error);
    await append(runId, {
      type: "action.failed",
      stageId,
      actionId: action.id,
      reason,
    });
    await append(runId, { type: "run.failed", reason });
  };

  const drive = async (runId: string) => {
    const initial = project(await events(runId));
    if (!initial || initial.run.status !== "running") return;
    const issue = initial.issue;
    const pipeline = initial.pipeline;
    for (const stage of pipeline.stages) {
      if (isStopping(runId) || (await alreadyStopped(runId))) return;
      let projected = project(await events(runId))!;
      const stageState = projected.stages.find(
        (item) => item.stage.id === stage.id,
      )!;
      if (stageState.status === "succeeded") continue;
      if (stageState.status === "pending")
        await append(runId, { type: "stage.started", stageId: stage.id });
      for (const action of stage.actions) {
        if (isStopping(runId)) return;
        projected = project(await events(runId))!;
        const state = projected.stages
          .find((item) => item.stage.id === stage.id)!
          .actions.find((item) => item.action.id === action.id)!;
        if (state.status === "succeeded") continue;
        if (state.status === "failed") {
          await append(runId, {
            type: "run.failed",
            reason: state.reason ?? `Action ${action.id} failed`,
          });
          return;
        }
        try {
          if (action.type === "agent-turn") {
            await performAgentTurn(
              runId,
              issue,
              projected.run.worktreeBranch,
              stage.id,
              action,
            );
          } else if (action.type === "approval") {
            await runApproval(
              runId,
              issue,
              projected.run.worktreeBranch,
              stage.id,
              stage.actions,
              action,
            );
          } else {
            await runShip(runId, issue, stage.id, action);
          }
        } catch (error) {
          if (detached) return;
          if (error instanceof DeliveryNeedsUserError) {
            await append(runId, {
              type: "action.needs_user_in_t3",
              stageId: stage.id,
              actionId: action.id,
              reason: error.message,
            });
            if (isStopping(runId)) return;
            return;
          }
          if (isStopping(runId)) return;
          await fail(runId, stage.id, action, error);
          return;
        }
      }
      await append(runId, { type: "stage.succeeded", stageId: stage.id });
    }
    if (!isStopping(runId)) await append(runId, { type: "run.succeeded" });
  };

  const launchDrive = (runId: string) => {
    if (detached) return Promise.resolve();
    if (active.has(runId)) return active.get(runId)!;
    const task = drive(runId)
      .catch(async (error: unknown) => {
        if (detached || error === engineDetached) return;
        const run = project(await events(runId));
        if (run?.run.status === "running" && !isStopping(runId)) {
          await append(runId, {
            type: "run.failed",
            reason: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => active.delete(runId));
    active.set(runId, task);
    return task;
  };

  return {
    async startRun(rawIssue: Issue): Promise<Run> {
      if (detached) throw new Error("Engine has been shut down");
      const issue = issueSchema.parse(rawIssue);
      const pipeline =
        definitions.get("flow") ?? definitions.values().next().value;
      if (!pipeline) throw new Error("No pipeline configured");
      const runId = clock.id();
      const branch = `feat/petals-${runId.slice(0, 8)}`;
      await append(runId, {
        type: "run.created",
        issue,
        pipeline,
        worktreeBranch: branch,
      });
      if (!detached) void launchDrive(runId);
      return project(await events(runId))!.run;
    },

    async approve(
      runId: string,
      actionId: string,
      input: ApprovalDecision,
    ): Promise<void> {
      if (detached) throw new Error("Engine has been shut down");
      const parsed = {
        decision: input.decision,
        comment: input.comment,
        ...(input.reviewedDocument
          ? { reviewedDocument: input.reviewedDocument }
          : {}),
      } as ApprovalDecision;
      const projection = project(await events(runId));
      if (
        isStopping(runId) ||
        !projection ||
        projection.run.status !== "running" ||
        projection.awaitingApproval?.actionId !== actionId
      )
        throw new Error("Approval is not currently awaited");
      const stage = projection.pipeline.stages.find(
        (item) => item.id === projection.awaitingApproval?.stageId,
      )!;
      const action = stage.actions.find((item) => item.id === actionId);
      if (action?.type !== "approval")
        throw new Error("Action is not an approval");
      const queueKey = `${runId}:${actionId}`;
      if (submittingApprovals.has(queueKey))
        throw new Error("Approval is already being submitted");
      const pendingStart = lastWhere(
        projection.events,
        (event) =>
          event.type === "action.started" && event.actionId === actionId,
      );
      if (!pendingStart || pendingStart.type !== "action.started")
        throw new Error("Approval action has not started");
      submittingApprovals.add(queueKey);
      try {
        await append(runId, {
          type:
            parsed.decision === "approve"
              ? "approval.approved"
              : "approval.changes_requested",
          stageId: projection.awaitingApproval.stageId,
          actionId,
          comment: parsed.comment,
        }, (current) => {
          const latest = project(current);
          if (
            isStopping(runId) ||
            !latest ||
            latest.run.status !== "running" ||
            latest.awaitingApproval?.actionId !== actionId ||
            latest.awaitingApproval.stageId !== projection.awaitingApproval!.stageId
          )
            throw new Error("Approval is not currently awaited");
          // Changes can be requested without a current document because they do not accept its content.
          if (parsed.decision !== "approve") return;
          const review = pendingReviewDocument(current);
          if (!review?.documentRequired) return;
          if (
            !review.document ||
            !parsed.reviewedDocument ||
            parsed.reviewedDocument.runId !== runId ||
            parsed.reviewedDocument.stageId !== review.document.stageId ||
            parsed.reviewedDocument.actionId !== review.document.actionId ||
            parsed.reviewedDocument.documentId !== review.document.documentId ||
            parsed.reviewedDocument.revision !== review.document.revision
          )
            throw new ApprovalReviewError(
              "Review changed or is unavailable. Refresh and review the current document before approving.",
            );
        });
        const resolve = approvals.get(queueKey);
        approvals.delete(queueKey);
        resolve?.(parsed);
      } finally {
        submittingApprovals.delete(queueKey);
      }
    },

    async grantPasses(
      runId: string,
      task: number,
      passes: number,
    ): Promise<void> {
      if (detached) throw new Error("Engine has been shut down");
      const validate = (current: RunEvent[]) => {
        if (!Number.isInteger(passes) || passes < 1 || passes > 10)
          throw new GrantPassesError("Passes must be an integer from 1 to 10");
        const latest = project(current);
        if (
          isStopping(runId) ||
          !latest ||
          latest.run.status !== "succeeded"
        )
          throw new GrantPassesError(
            "Passes can only be granted to a succeeded run",
          );
        const progress = lastWhere(
          current,
          (event) => event.type === "ship.task_progress",
        );
        const exhausted =
          progress?.type === "ship.task_progress"
            ? progress.tasks.find(
                (item) => item.task === task && item.status === "exhausted",
              )
            : undefined;
        if (!exhausted)
          throw new GrantPassesError(
            `Task ${task} is not exhausted in the latest ship progress`,
          );
        const shipStage = latest.pipeline.stages.find((stage) =>
          stage.actions.some((action) => action.type === "ship-relay"),
        );
        const shipAction = shipStage?.actions.find(
          (action) => action.type === "ship-relay",
        );
        if (!shipStage || !shipAction)
          throw new GrantPassesError("The run has no Ship relay to reopen");
        return {
          stageId: shipStage.id,
          actionId: shipAction.id,
          budget: exhausted.budget + passes,
        };
      };
      const initial = validate(await events(runId));
      await append(
        runId,
        {
          type: "ship.passes_granted",
          stageId: initial.stageId,
          actionId: initial.actionId,
          task,
          passes,
          budget: initial.budget,
        },
        (current) => {
          const latest = validate(current);
          if (
            latest.stageId !== initial.stageId ||
            latest.actionId !== initial.actionId ||
            latest.budget !== initial.budget
          )
            throw new GrantPassesError(
              "Ship progress changed before passes could be granted",
            );
        },
      );
      void launchDrive(runId);
    },

    async stop(runId: string): Promise<void> {
      if (detached) throw new Error("Engine has been shut down");
      if (stopTasks.has(runId)) return;
      const inFlight = stopRequests.get(runId);
      if (inFlight) return inFlight;
      const task = (async () => {
        stopping.add(runId);
        try {
          const projection = project(await events(runId));
          if (!projection || projection.run.status !== "running") {
            stopping.delete(runId);
            return;
          }
          const stageId = projection.run.currentStageId ?? "__engine__";
          const stopKey = key(runId, stageId, "__stop__", "interrupt");
          if (
            !operationStarts(await events(runId), "__stop__").some(
              (event) =>
                event.type === "action.started" &&
                event.idempotencyKey === stopKey,
            )
          )
            await append(runId, {
              type: "action.started",
              stageId,
              actionId: "__stop__",
              idempotencyKey: stopKey,
            });

          const thread = projection.run.threadId;
          if (thread) {
            try {
              await awaitLocal(() => runtime.interrupt(thread));
            } catch (error) {
              if (detached) return;
              await stopNeedsUser(
                runId,
                stageId,
                "__stop__",
                `Could not interrupt T3 thread: ${error instanceof Error ? error.message : String(error)}`,
              );
              stopping.delete(runId);
              return;
            }
          }
          const approvalKey = `${runId}:${projection.awaitingApproval?.actionId}`;
          const resolveApproval = approvals.get(approvalKey);
          approvals.delete(approvalKey);
          resolveApproval?.({ decision: "changes_requested", comment: "" });
          scheduleStopRecovery(runId, Boolean(thread));
        } catch (error) {
          stopping.delete(runId);
          if (error !== engineDetached) throw error;
        }
      })();
      stopRequests.set(runId, task);
      try {
        await task;
      } finally {
        stopRequests.delete(runId);
      }
    },

    async resumeAll(): Promise<void> {
      if (detached) throw new Error("Engine has been shut down");
      const incomplete = await callStore(() => store.incompleteRuns());
      for (const entry of incomplete) {
        if (detached) return;
        const validated = entry.events.map((event) =>
          runEventSchema.parse(event),
        );
        eventsByRun.set(entry.runId, validated);
        const projection = project(validated);
        if (!projection || projection.run.status !== "running") continue;
        const stopIntent = validated.some(
          (event) =>
            event.type === "action.started" && event.actionId === "__stop__",
        );
        if (stopIntent) {
          scheduleStopRecovery(entry.runId, false);
          continue;
        }
        void launchDrive(entry.runId);
      }
    },

    subscribe(runId: string, listener: RunListener): () => void {
      if (detached) throw new Error("Engine has been shut down");
      let set = listeners.get(runId);
      if (!set) listeners.set(runId, (set = new Set()));
      set.add(listener);
      return () => {
        set?.delete(listener);
        if (set?.size === 0) listeners.delete(runId);
      };
    },

    /**
     * Detach local orchestration without stopping T3 runs or writing terminal events.
     * Await this before closing the EventStore; next boot reconciles any unrecorded receipt.
     * Already-issued runtime calls can finish later, but their results are ignored locally.
     */
    shutdown(): Promise<void> {
      if (shutdownPromise) return shutdownPromise;
      detached = true;
      resolveDetached();
      approvals.clear();
      listeners.clear();
      try {
        void Promise.resolve(runtime.dispose?.()).catch(() => undefined);
      } catch {
        // Adapter cleanup is best-effort; detachment itself remains local and deterministic.
      }
      shutdownPromise = (async () => {
        await Promise.allSettled(active.values());
        await Promise.allSettled(stopRequests.values());
        await Promise.allSettled(stopTasks.values());
        await Promise.allSettled(storeOperations);
      })();
      return shutdownPromise;
    },
  };
}

function render(template: string, issue: Issue, comment: string) {
  return template
    .replaceAll("{{issue.title}}", neutralizeData(issue.title))
    .replaceAll("{{issue.body}}", neutralizeData(issue.body))
    .replaceAll("{{run.comment}}", neutralizeData(comment));
}

function neutralizeData(value: string) {
  return value
    .replace(/`{3,}/g, (run) => run.split("").join("\u200b"))
    .replaceAll("<!-- petals-delivery:", "<\u200b!-- petals-delivery:");
}
