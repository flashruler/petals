import { useEffect, useState } from "react";
import type { RunsResponse } from "@petals/contracts";
import { api } from "../api";
import styles from "./App.module.css";

function age(date: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(date)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export function RunsList() {
  const [data, setData] = useState<RunsResponse | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let active = true;
    api
      .runs()
      .then((result) => active && setData(result))
      .catch((reason: unknown) => {
        if (active)
          setError(
            reason instanceof Error ? reason.message : "Could not load runs.",
          );
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!data?.runs.length) return;
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [data?.runs.length]);

  return (
    <section>
      <div className={styles.pageHeading}>
        <div>
          <p className={styles.eyebrow}>WORKSPACE</p>
          <h1>Runs</h1>
          <p className={styles.muted}>Issues moving through your flow.</p>
        </div>
        <a className={styles.primaryLink} href="/new">
          Start a run <span aria-hidden="true">↗</span>
        </a>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          Couldn’t load runs: {error}
        </p>
      )}
      {!data && !error && (
        <p className={styles.loading} role="status">
          Loading runs…
        </p>
      )}
      {data && data.runs.length === 0 && (
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon} aria-hidden="true">
            ✿
          </span>
          <h2>No runs yet</h2>
          <p>Post an issue to start a flow.</p>
          <a href="/new">Create an issue</a>
        </div>
      )}
      {data && data.runs.length > 0 && (
        <div className={styles.runTable}>
          <div className={styles.tableHead}>
            <span>ISSUE</span>
            <span>PROJECT</span>
            <span>STAGE</span>
            <span>STATUS</span>
            <span>CREATED</span>
          </div>
          {data.runs.map(({ run, issueTitle, projectName }) => (
            <a
              className={styles.runRow}
              href={`/runs/${encodeURIComponent(run.id)}`}
              key={run.id}
            >
              <strong>{issueTitle}</strong>
              <span>{projectName}</span>
              <span>{run.currentStageId ?? "Queued"}</span>
              <span>
                <StatusPill status={run.status} />
              </span>
              <time dateTime={run.createdAt}>{age(run.createdAt, now)}</time>
            </a>
          ))}
        </div>
      )}
    </section>
  );
}

export function StatusPill({ status }: { status: string }) {
  const className = status
    .toLowerCase()
    .replaceAll("-", "_")
    .replaceAll(" ", "_");
  return (
    <span
      className={`${styles.statusPill} ${styles[`status_${className}`] ?? ""}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}
