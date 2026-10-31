import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Project } from "@petals/contracts";
import { api } from "../api";
import styles from "./App.module.css";

export function NewIssue({ navigate }: { navigate(to: string): void }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectError, setProjectError] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let active = true;
    api.projects().then((result) => active && setProjects(result.projects)).catch((reason: unknown) => {
      if (active) setProjectError(reason instanceof Error ? reason.message : "Could not load projects.");
    });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setSubmitting(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const result = await api.createIssue({
        title: String(form.get("title") ?? "").trim(),
        body: String(form.get("body") ?? ""),
        projectId: String(form.get("projectId") ?? ""),
      });
      navigate(`/runs/${encodeURIComponent(result.run.id)}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create the run.");
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section className={styles.formPage}>
      <p className={styles.eyebrow}>MANUAL INTAKE</p>
      <h1>What should we work on?</h1>
      <p className={styles.muted}>Petals will take this issue through study, spec, and ship.</p>
      {projectError && <p role="alert" className={styles.error}>Couldn’t load projects: {projectError}</p>}
      <form className={styles.issueForm} onSubmit={submit}>
        <label htmlFor="title">Issue title</label>
        <input id="title" name="title" required maxLength={200} placeholder="Add a slugify helper" />
        <label htmlFor="body">Details</label>
        <textarea id="body" name="body" rows={7} placeholder="Describe the change and any acceptance criteria." />
        <label htmlFor="projectId">T3 project</label>
        <select id="projectId" name="projectId" required disabled={!projects || projects.length === 0} defaultValue="">
          <option value="" disabled>{projects ? "Select a project" : "Loading projects…"}</option>
          {projects?.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select>
        {projects?.length === 0 && <p className={styles.muted}>No T3 projects are available.</p>}
        {error && <p className={styles.error} role="alert">Couldn’t create run: {error}</p>}
        <div className={styles.formActions}><a href="/">Cancel</a><button className={styles.primaryButton} type="submit" disabled={submitting || !projects?.length}>{submitting ? "Creating…" : "Create run"}</button></div>
      </form>
    </section>
  );
}
