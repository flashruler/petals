import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ModelsResponse, Project } from "@petals/contracts";
import { api } from "../api";
import styles from "./App.module.css";

export function NewIssue({ navigate }: { navigate(to: string): void }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [providers, setProviders] = useState<ModelsResponse["providers"]>([]);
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

  useEffect(() => {
    let active = true;
    api.models().then((result) => active && setProviders(result.providers)).catch(() => {
      if (active) setProviders([]);
    });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current) return;
    const form = new FormData(event.currentTarget);
    const attachmentInput = event.currentTarget.elements.namedItem("attachments") as HTMLInputElement;
    const attachments = Array.from(attachmentInput.files ?? []).filter((file) => file.name !== "");
    if (attachments.length > 8) {
      setError("Choose no more than 8 attachments.");
      return;
    }
    form.set("title", String(form.get("title") ?? "").trim());
    form.delete("attachments");
    for (const attachment of attachments) form.append("attachments", attachment);
    if (!form.get("modelSelection")) form.delete("modelSelection");
    lock.current = true;
    setSubmitting(true);
    setError("");
    try {
      const result = await api.createIssue(form);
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
        <label htmlFor="modelSelection">Orchestrator model</label>
        <select id="modelSelection" name="modelSelection" defaultValue="">
          <option value="">Default — Claude Opus 5.5</option>
          {providers.map((provider) => (
            <optgroup key={provider.instanceId} label={provider.name}>
              {provider.models.map(({ id, label }) => (
                <option
                  key={`${provider.instanceId}:${id}`}
                  value={JSON.stringify({ instanceId: provider.instanceId, model: id })}
                >
                  {label ?? id}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className={styles.muted}>Runs study and spec. Codex is used only if you pick it.</p>
        <label htmlFor="attachments">Attachments</label>
        <input id="attachments" name="attachments" type="file" multiple />
        {error && <p className={styles.error} role="alert">Couldn’t create run: {error}</p>}
        <div className={styles.formActions}><a href="/">Cancel</a><button className={styles.primaryButton} type="submit" disabled={submitting || !projects?.length}>{submitting ? "Creating…" : "Create run"}</button></div>
      </form>
    </section>
  );
}
