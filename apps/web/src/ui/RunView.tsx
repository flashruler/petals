import { useEffect, useMemo, useRef, useState } from "react";
import {
  project,
  type RunProjection,
  type ProjectedAction,
} from "@petals/engine/project";
import {
  runEventSchema,
  type GetRunResponse,
  type RunEvent,
} from "@petals/contracts";
import { api } from "../api";
import { StatusPill } from "./RunsList";
import styles from "./App.module.css";

export function RunView({ runId }: { runId: string }) {
  return <RunViewSession key={runId} runId={runId} />;
}

function RunViewSession({ runId }: { runId: string }) {
  const [initial, setInitial] = useState<GetRunResponse | null>(null);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [projectName, setProjectName] = useState<string>();
  const [loadingError, setLoadingError] = useState("");
  const [liveError, setLiveError] = useState("");
  const [actionError, setActionError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [comment, setComment] = useState("");
  const lock = useRef(false);
  const sessionActive = useRef(true);

  useEffect(() => {
    let active = true;
    sessionActive.current = true;
    api
      .run(runId)
      .then((result) => {
        if (!active) return;
        setInitial(result);
        setEvents((current) => mergeEvents(current, result.events));
        api
          .projects()
          .then(({ projects }) => {
            if (active)
              setProjectName(
                projects.find(
                  (project) => project.id === result.issue.projectId,
                )?.name,
              );
          })
          .catch(() => undefined);
      })
      .catch((reason: unknown) => {
        if (active)
          setLoadingError(
            reason instanceof Error
              ? reason.message
              : "Could not load this run.",
          );
      });
    const source = new EventSource(
      `/api/runs/${encodeURIComponent(runId)}/events`,
    );
    const onMessage = (message: MessageEvent<string>) => {
      if (!active) return;
      try {
        const parsed = runEventSchema.safeParse(JSON.parse(message.data));
        if (!parsed.success || parsed.data.runId !== runId) {
          setLiveError("A live update was invalid and was ignored.");
          return;
        }
        setLiveError("");
        setEvents((current) => mergeEvents(current, [parsed.data]));
      } catch {
        setLiveError("A live update could not be read and was ignored.");
      }
    };
    source.addEventListener("message", onMessage as EventListener);
    source.onerror = () => {
      if (active) setLiveError("Live updates disconnected; reconnecting…");
    };
    return () => {
      active = false;
      sessionActive.current = false;
      source.removeEventListener("message", onMessage as EventListener);
      source.close();
    };
  }, [runId]);

  const projection = useMemo(() => project(events), [events]);

  async function submitApproval(decision: "approve" | "changes_requested") {
    const awaiting = projection?.awaitingApproval;
    if (!awaiting || lock.current) return;
    lock.current = true;
    setSubmitting(true);
    setActionError("");
    try {
      await api.approve(runId, awaiting.actionId, { decision, comment });
      if (!sessionActive.current) return;
      setComment("");
      const refreshed = await api.run(runId);
      if (!sessionActive.current) return;
      setInitial(refreshed);
      setEvents((current) => mergeEvents(current, refreshed.events));
    } catch (reason) {
      if (sessionActive.current)
        setActionError(
          reason instanceof Error
            ? reason.message
            : "Could not submit approval.",
        );
    } finally {
      lock.current = false;
      if (sessionActive.current) setSubmitting(false);
    }
  }

  async function stop() {
    if (!projection || lock.current) return;
    lock.current = true;
    setSubmitting(true);
    setActionError("");
    try {
      await api.stop(runId);
      if (!sessionActive.current) return;
      const refreshed = await api.run(runId);
      if (!sessionActive.current) return;
      setInitial(refreshed);
      setEvents((current) => mergeEvents(current, refreshed.events));
    } catch (reason) {
      if (sessionActive.current)
        setActionError(
          reason instanceof Error ? reason.message : "Could not stop this run.",
        );
    } finally {
      lock.current = false;
      if (sessionActive.current) setSubmitting(false);
    }
  }

  if (loadingError)
    return (
      <p className={styles.error} role="alert">
        Couldn’t load run: {loadingError}
      </p>
    );
  if (!initial)
    return (
      <p className={styles.loading} role="status">
        Loading run…
      </p>
    );
  if (!projection)
    return (
      <p className={styles.error} role="alert">
        Run state is unavailable because its event log has no run-created event.
      </p>
    );

  return (
    <RunDetails
      projection={projection}
      projectName={projectName}
      comment={comment}
      setComment={setComment}
      submitting={submitting}
      actionError={actionError}
      liveError={liveError}
      onApproval={submitApproval}
      onStop={stop}
    />
  );
}

function mergeEvents(current: RunEvent[], incoming: RunEvent[]) {
  const bySeq = new Map(current.map((event) => [event.seq, event]));
  for (const event of incoming)
    if (!bySeq.has(event.seq)) bySeq.set(event.seq, event);
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq);
}

export function RunDetails({
  projection,
  projectName,
  comment,
  setComment,
  submitting,
  actionError,
  liveError,
  onApproval,
  onStop,
}: {
  projection: RunProjection;
  projectName?: string;
  comment: string;
  setComment(value: string): void;
  submitting: boolean;
  actionError: string;
  liveError: string;
  onApproval(decision: "approve" | "changes_requested"): void;
  onStop(): void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const actionDisplays = useMemo(() => {
    const displays = new Map<ProjectedAction, ActionDisplay>();
    for (const stage of projection.stages) {
      for (const action of stage.actions) {
        displays.set(
          action,
          actionDisplay(projection, stage.stage.id, action, now),
        );
      }
    }
    return displays;
  }, [projection, now]);
  const hasActiveDuration = [...actionDisplays.values()].some(
    (display) => display.active,
  );
  const needsUser = currentNeedsUserInT3(projection);

  useEffect(() => {
    if (!hasActiveDuration) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [hasActiveDuration]);

  const awaitingAction =
    projection.awaitingApproval &&
    projection.stages
      .flatMap((stage) => stage.actions)
      .find(
        (action) => action.action.id === projection.awaitingApproval?.actionId,
      );
  const prompt =
    awaitingAction?.question ??
    awaitingAction?.summary ??
    projection.lastSummary;
  const doneOutcome = {
    running: { status: "Pending", label: "Flow in progress" },
    succeeded: { status: "Succeeded", label: "Flow complete" },
    failed: { status: "Failed", label: "Flow failed" },
    stopped: { status: "Stopped", label: "Flow stopped" },
  }[projection.run.status];

  return (
    <section>
      <a className={styles.backLink} href="/">
        ← All runs
      </a>
      <div className={styles.runHeading}>
        <div>
          <p className={styles.eyebrow}>
            {projection.issue.source.toUpperCase()} ·{" "}
            {projectName ?? projection.issue.projectId}
          </p>
          <h1>{projection.issue.title}</h1>
          <p className={styles.muted}>
            {projection.issue.body || "No additional details."}
          </p>
        </div>
        <div className={styles.runControls}>
          <StatusPill status={projection.run.status} />
          {projection.run.status === "running" && (
            <button
              type="button"
              className={styles.stopButton}
              disabled={submitting}
              onClick={onStop}
            >
              Stop
            </button>
          )}
        </div>
      </div>
      {liveError && (
        <p className={styles.liveNotice} role="status">
          {liveError}
        </p>
      )}
      {actionError && (
        <p className={styles.error} role="alert">
          {actionError}
        </p>
      )}
      {needsUser && (
        <div className={styles.needsYou}>
          <div>
            <strong>Needs you in T3</strong>
            <p>{needsUser.reason}</p>
          </div>
          <ThreadLink threadId={projection.run.threadId} />
        </div>
      )}
      <div className={styles.pipeline} aria-label="Run pipeline">
        {projection.stages.map((stage) => {
          const needsYou =
            needsUser?.stageId === stage.stage.id ||
            stage.actions.some(
              (action) =>
                action.action.type === "approval" &&
                approvalIsWaiting(projection, stage.stage.id, action.action.id),
            );
          const stageStatus = effectiveStageStatus(
            projection,
            stage.stage.id,
            stage.status,
            needsYou,
          );
          return (
            <section
              className={styles.stageColumn}
              key={stage.stage.id}
              aria-label={`${stage.stage.name}: ${stageStatus}`}
            >
              <div className={styles.stageHeading}>
                <div>
                  <span className={styles.stageIndex}>
                    {String(projection.stages.indexOf(stage) + 1).padStart(
                      2,
                      "0",
                    )}
                  </span>
                  <h2>{stage.stage.name}</h2>
                </div>
                <span
                  className={`${styles.stageDot} ${styles[`dot_${stageStatus.replaceAll(" ", "_")}`] ?? ""}`}
                  aria-hidden="true"
                />
              </div>
              <p className={styles.stageStatus}>{stageStatus}</p>
              {stage.actions.length === 0 ? (
                <article
                  className={`${styles.actionCard} ${styles.sourceCard}`}
                >
                  <span className={styles.sourceIcon} aria-hidden="true">
                    ✿
                  </span>
                  <strong>Issue received</strong>
                  <span className={styles.cardMeta}>Source</span>
                </article>
              ) : (
                stage.actions.map((action) => (
                  <ActionCard
                    key={action.action.id}
                    display={actionDisplays.get(action)!}
                    projected={action}
                    threadId={projection.run.threadId}
                  />
                ))
              )}
              {projection.run.status === "running" &&
                projection.awaitingApproval?.stageId === stage.stage.id &&
                approvalIsWaiting(
                  projection,
                  stage.stage.id,
                  projection.awaitingApproval.actionId,
                ) && (
                  <article
                    className={`${styles.actionCard} ${styles.approvalCard}`}
                  >
                    <p className={styles.eyebrow}>REVIEW REQUIRED</p>
                    <h3>{awaitingAction?.action.name ?? "Approval"}</h3>
                    <p>
                      {projection.awaitingApproval.question ??
                        prompt ??
                        "Review the current work before continuing."}
                    </p>
                    <label htmlFor="approval-comment">
                      Comment <span>(optional)</span>
                    </label>
                    <textarea
                      id="approval-comment"
                      rows={3}
                      value={comment}
                      onChange={(event) => setComment(event.target.value)}
                      placeholder="Add a note for the next turn"
                    />
                    <button
                      type="button"
                      className={styles.primaryButton}
                      disabled={submitting}
                      onClick={() => onApproval("approve")}
                    >
                      {submitting ? "Sending…" : "Approve"}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      disabled={submitting}
                      onClick={() => onApproval("changes_requested")}
                    >
                      Request changes
                    </button>
                  </article>
                )}
            </section>
          );
        })}
        <section className={styles.doneColumn} aria-label="Done">
          <div className={styles.stageHeading}>
            <div>
              <span className={styles.stageIndex}>✓</span>
              <h2>Done</h2>
            </div>
          </div>
          <p className={styles.stageStatus}>{doneOutcome.status}</p>
          <article className={`${styles.actionCard} ${styles.doneCard}`}>
            <span aria-hidden="true">✦</span>
            <strong>{doneOutcome.label}</strong>
          </article>
        </section>
      </div>
    </section>
  );
}

function effectiveStageStatus(
  projection: RunProjection,
  stageId: string,
  status: RunProjection["stages"][number]["status"],
  needsYou: boolean,
) {
  if (
    projection.run.currentStageId === stageId &&
    projection.run.status === "failed"
  )
    return "failed";
  if (
    projection.run.currentStageId === stageId &&
    projection.run.status === "stopped"
  )
    return "stopped";
  return needsYou && projection.run.status === "running"
    ? "needs you"
    : status.replaceAll("_", " ");
}

function currentNeedsUserInT3(projection: RunProjection) {
  const needsUser = projection.needsUserInT3;
  if (!needsUser || projection.run.status !== "running") return undefined;

  const event = projection.events
    .filter(
      (item): item is Extract<RunEvent, { type: "action.needs_user_in_t3" }> =>
        item.type === "action.needs_user_in_t3" &&
        item.actionId === needsUser.actionId,
    )
    .at(-1);
  if (!event) return undefined;

  const stage = projection.stages.find(
    (item) => item.stage.id === event.stageId,
  );
  const action = stage?.actions.find(
    (item) => item.action.id === needsUser.actionId,
  );
  if (!stage || action?.status !== "needs_user_in_t3") return undefined;

  const latestStageEvent = projection.events
    .filter(
      (item) =>
        (item.type === "stage.started" || item.type === "stage.succeeded") &&
        item.stageId === event.stageId,
    )
    .at(-1);
  if (latestStageEvent && latestStageEvent.seq > event.seq) return undefined;

  return { stageId: event.stageId, reason: needsUser.reason };
}

function approvalIsWaiting(
  projection: RunProjection,
  stageId: string,
  actionId: string,
) {
  if (
    projection.run.status !== "running" ||
    projection.awaitingApproval?.stageId !== stageId ||
    projection.awaitingApproval.actionId !== actionId
  )
    return false;
  const stage = projection.stages.find((item) => item.stage.id === stageId);
  const index =
    stage?.stage.actions.findIndex((action) => action.id === actionId) ?? -1;
  const preceding =
    index < 0
      ? undefined
      : stage?.stage.actions
          .slice(0, index)
          .reverse()
          .find((action) => action.type === "agent-turn");
  const decisions = projection.events.filter(
    (event) =>
      (event.type === "approval.approved" ||
        event.type === "approval.changes_requested") &&
      event.stageId === stageId &&
      event.actionId === actionId,
  );
  const latestDecision = decisions.at(-1);
  if (latestDecision?.type === "approval.approved") return false;
  if (latestDecision?.type === "approval.changes_requested") {
    if (preceding?.type !== "agent-turn") return false;
    return projection.events.some(
      (event) =>
        event.type === "action.needs_input" &&
        event.stageId === stageId &&
        event.actionId === preceding.id &&
        event.seq > latestDecision.seq,
    );
  }
  return true;
}

type ActionDisplay = {
  status: string;
  duration: string;
  active: boolean;
  reason?: string;
};

function actionDisplay(
  projection: RunProjection,
  stageId: string,
  projected: ProjectedAction,
  now: number,
): ActionDisplay {
  const { action } = projected;
  const events = projection.events;
  const actionStarts = events.filter(
    (event): event is Extract<RunEvent, { type: "action.started" }> =>
      event.type === "action.started" &&
      event.stageId === stageId &&
      event.actionId === action.id &&
      !event.idempotencyKey.startsWith("@receipt:"),
  );
  const durationStart =
    action.type === "ship-relay"
      ? actionStarts.find(
          (event) =>
            event.idempotencyKey.endsWith(":ship") ||
            event.idempotencyKey.endsWith(":configure-ship"),
        )
      : actionStarts.at(-1);
  const latestSuboperationStart = durationStart
    ? actionStarts.filter((event) => event.seq > durationStart.seq).at(-1)
    : undefined;
  const actionEvents =
    durationStart &&
    events.filter(
      (event) =>
        event.seq > durationStart.seq &&
        "actionId" in event &&
        event.stageId === stageId &&
        event.actionId === action.id &&
        (event.type === "action.succeeded" ||
          event.type === "action.failed" ||
          event.type === "action.needs_input" ||
          event.type === "action.needs_user_in_t3"),
    );
  const latestOutcome = actionEvents?.at(-1);
  const latestActionEvent =
    latestOutcome &&
    (!latestSuboperationStart ||
      latestOutcome.seq > latestSuboperationStart.seq)
      ? latestOutcome
      : undefined;
  const latestActionActivitySeq = Math.max(
    latestOutcome?.seq ?? -1,
    latestSuboperationStart?.seq ?? -1,
  );
  let status: string = projected.status;
  let startedAt = durationStart?.at;
  let endedAt =
    latestActionEvent?.type === "action.needs_user_in_t3"
      ? undefined
      : latestActionEvent?.at;

  const stageSucceeded = events
    .filter(
      (event) => event.type === "stage.succeeded" && event.stageId === stageId,
    )
    .at(-1);
  const runTerminal = events.find(
    (event) => event.type === "run.failed" || event.type === "run.stopped",
  );

  if (action.type === "approval") {
    const decision = events
      .filter(
        (event) =>
          (event.type === "approval.approved" ||
            event.type === "approval.changes_requested") &&
          event.stageId === stageId &&
          event.actionId === action.id,
      )
      .at(-1);
    if (
      latestActionEvent?.type === "action.failed" ||
      projected.status === "failed"
    ) {
      status = "failed";
    } else if (
      latestActionEvent?.type === "action.succeeded" ||
      projected.status === "succeeded"
    ) {
      status = "succeeded";
    } else if (stageSucceeded && stageSucceeded.seq > latestActionActivitySeq) {
      status = "succeeded";
      endedAt = stageSucceeded.at;
    } else if (latestActionEvent?.type === "action.needs_input") {
      status = "needs_input";
    } else if (latestActionEvent?.type === "action.needs_user_in_t3") {
      status = "needs_user_in_t3";
      endedAt = undefined;
    } else if (
      projection.run.currentStageId === stageId &&
      (projection.run.status === "failed" ||
        projection.run.status === "stopped")
    ) {
      status = projection.run.status;
      endedAt = runTerminal?.at ?? endedAt;
    } else if (decision?.type === "approval.approved") {
      status = "succeeded";
      startedAt =
        actionStarts.filter((event) => event.seq < decision.seq).at(-1)?.at ??
        startedAt;
      endedAt = decision.at;
    } else if (decision?.type === "approval.changes_requested") {
      const latestStartAfterRequest = actionStarts
        .filter((event) => event.seq > decision.seq)
        .at(-1);
      status = "in_progress";
      startedAt = approvalIsWaiting(projection, stageId, action.id)
        ? (latestStartAfterRequest?.at ?? decision.at)
        : decision.at;
      endedAt = undefined;
    }
  } else if (
    latestActionEvent?.type === "action.failed" ||
    projected.status === "failed"
  ) {
    status = "failed";
  } else if (
    latestActionEvent?.type === "action.succeeded" ||
    projected.status === "succeeded"
  ) {
    status = "succeeded";
  } else if (stageSucceeded && stageSucceeded.seq > latestActionActivitySeq) {
    status = "succeeded";
    endedAt = stageSucceeded.at;
  } else if (latestActionEvent?.type === "action.needs_user_in_t3") {
    status = "needs_user_in_t3";
    endedAt = undefined;
  }

  if (
    projection.run.currentStageId === stageId &&
    (status === "in_progress" ||
      status === "needs_input" ||
      status === "needs_user_in_t3") &&
    (projection.run.status === "failed" || projection.run.status === "stopped")
  ) {
    status = projection.run.status;
    endedAt = runTerminal?.at ?? endedAt;
  }

  const active = Boolean(
    startedAt && !endedAt && projection.run.status === "running",
  );
  const duration = startedAt
    ? formatDuration(
        (endedAt ? Date.parse(endedAt) : now) - Date.parse(startedAt),
      )
    : "—";
  const reason =
    (status === "needs_user_in_t3" &&
      latestActionEvent?.type === "action.needs_user_in_t3") ||
    (status === "failed" && latestActionEvent?.type === "action.failed")
      ? projected.reason
      : undefined;
  return {
    status,
    duration,
    active,
    reason,
  };
}

function ActionCard({
  display,
  projected,
  threadId,
}: {
  display: ActionDisplay;
  projected: ProjectedAction;
  threadId: string | null;
}) {
  return (
    <article className={styles.actionCard}>
      <div className={styles.cardTitle}>
        <strong>{projected.action.name}</strong>
        <StatusPill status={display.status} />
      </div>
      <p className={styles.cardMeta}>Duration · {display.duration}</p>
      {projected.summary && (
        <p className={styles.cardSummary}>{projected.summary}</p>
      )}
      {display.reason && <p className={styles.errorText}>{display.reason}</p>}
      {projected.action.type === "ship-relay" &&
        projected.modelChanges?.map((change) => (
          <p className={styles.cardMeta} key={change.seq}>
            {change.phase === "ship" ? "Ship" : "Return"} model · {change.model}{" "}
            · Provider instance: {change.instanceId}
          </p>
        ))}
      {projected.tasks && projected.tasks.length > 0 && (
        <div className={styles.taskList} aria-label="Ship tasks">
          {projected.tasks.map((task) => (
            <div className={styles.taskRow} key={task.task}>
              <span>Task {task.task}</span>
              <span>pass {task.pass} of 3</span>
              <StatusPill status={task.status} />
            </div>
          ))}
        </div>
      )}
      <ThreadLink threadId={threadId} />
    </article>
  );
}

function ThreadLink({ threadId }: { threadId: string | null }) {
  return threadId ? (
    <a
      className={styles.threadLink}
      href={`t3-thread://v1/${encodeURIComponent(threadId)}`}
    >
      View in T3 <span aria-hidden="true">↗</span>
    </a>
  ) : (
    <span className={styles.threadFallback}>Thread not attached yet</span>
  );
}

function formatDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}
