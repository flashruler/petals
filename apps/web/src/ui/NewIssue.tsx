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
  const [fileNames, setFileNames] = useState<string[]>([]);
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
      <form onSubmit={submit}>
        <div className={styles.composer}>
          <input id="title" name="title" aria-label="Issue title" className={styles.composerTitle} required maxLength={200} placeholder="Issue title" autoComplete="off" />
          <textarea id="body" name="body" aria-label="Details" className={styles.composerBody} rows={5} placeholder="Describe the change and any acceptance criteria." />
          {fileNames.length > 0 && (
            <ul className={styles.fileChips} aria-label="Selected attachments">
              {fileNames.map((name, index) => <li key={`${index}:${name}`}>{name}</li>)}
            </ul>
          )}
          <div className={styles.composerBar}>
            <input id="attachments" name="attachments" aria-label="Attachments" className={styles.visuallyHidden} type="file" multiple onChange={(event) => setFileNames(Array.from(event.currentTarget.files ?? [], (file) => file.name))} />
            <label htmlFor="attachments" className={styles.iconButton} title="Attach files">
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
            </label>
            <span className={styles.composerSpacer} />
            <select id="modelSelection" name="modelSelection" aria-label="Orchestrator model" title="Runs study and spec. Codex is used only if you pick it." className={styles.pillSelect} defaultValue="">
              <option value="">Claude Opus 5.5</option>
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
            <button className={styles.sendButton} type="submit" aria-label="Create run" title="Create run" aria-busy={submitting} disabled={submitting || !projects?.length}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </button>
          </div>
        </div>
        <div className={styles.composerFooter}>
          <select id="projectId" name="projectId" aria-label="T3 project" className={styles.ghostSelect} required disabled={!projects || projects.length === 0} defaultValue="">
            <option value="" disabled>{projects ? (projects.length ? "Select a project" : "No T3 projects") : "Loading projects…"}</option>
            {projects?.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <a href="/">Cancel</a>
        </div>
        {error && <p className={styles.error} role="alert">Couldn’t create run: {error}</p>}
      </form>
    </section>
  );
}
