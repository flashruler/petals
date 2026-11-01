import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api";
import { NewIssue } from "../src/ui/NewIssue";
import { responseRun } from "./fixtures";

afterEach(cleanup);

describe("typed API helpers", () => {
  it("validates project and run envelopes from the shared contracts", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ projects: [{ id: "p1", name: "Petals" }] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ runs: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ runs: [null] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ ...responseRun(), events: [null] }) });
    vi.stubGlobal("fetch", fetchMock);
    await expect(api.projects()).resolves.toEqual({ projects: [{ id: "p1", name: "Petals" }] });
    await expect(api.runs()).resolves.toEqual({ runs: [] });
    await expect(api.runs()).rejects.toThrow();
    await expect(api.run("run-1")).rejects.toThrow();
  });

  it("sends contract-shaped create, approval, and stop requests", async () => {
    const issue = responseRun().issue;
    const run = responseRun().run;
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ issue, run }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ run }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ run }) });
    vi.stubGlobal("fetch", fetchMock);

    const issueForm = new FormData();
    issueForm.set("title", "Add a helper");
    issueForm.set("body", "Details");
    issueForm.set("projectId", "project-1");
    issueForm.append("attachments", new File(["image"], "diagram.png", { type: "image/png" }));
    await api.createIssue(issueForm);
    await api.approve("run-1", "approve-outline", { decision: "changes_requested", comment: "One tweak" });
    await api.stop("run-1");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/issues");
    const createRequest = fetchMock.mock.calls[0]?.[1];
    const multipartBody = createRequest?.body as FormData;
    expect(createRequest?.body).toBe(issueForm);
    expect(createRequest?.headers).not.toHaveProperty("content-type");
    expect(multipartBody.get("title")).toBe("Add a helper");
    expect(multipartBody.get("attachments")).toBeInstanceOf(File);
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toHaveProperty("content-type", "application/json");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/runs/run-1/approvals/approve-outline");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ decision: "changes_requested", comment: "One tweak" });
    expect(fetchMock.mock.calls[2]?.[0]).toBe("/api/runs/run-1/stop");
  });

  it("sends a contract-shaped pass grant request", async () => {
    const run = responseRun().run;
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ run }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.grantPasses("run/1", 6, 2)).resolves.toEqual({ run });
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/runs/run%2F1/tasks/6/passes");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ passes: 2 });
  });

  it("parses the available model providers", async () => {
    const providers = [{
      instanceId: "claude-primary",
      name: "Claude Main",
      kind: "claude",
      models: [{ id: "claude-opus-5-5", label: "Claude Opus 5.5" }],
    }];
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ providers }),
    }));

    await expect(api.models()).resolves.toEqual({ providers });
  });

  it("blocks submission when more than 8 attachments are selected", async () => {
    const fetchMock = vi.fn((path: string) => {
      if (path === "/api/projects") {
        return Promise.resolve({ ok: true, json: async () => ({ projects: [{ id: "p1", name: "Petals" }] }) });
      }
      if (path === "/api/models") {
        return Promise.resolve({ ok: false, status: 502, text: async () => "Could not load models." });
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(NewIssue, { navigate: vi.fn() }));

    await screen.findByRole("option", { name: "Petals" });
    fireEvent.change(screen.getByLabelText("Issue title"), { target: { value: "Attach files" } });
    fireEvent.change(screen.getByLabelText("T3 project"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("Attachments"), {
      target: {
        files: Array.from({ length: 9 }, (_, index) => new File(["file"], `file-${index}.txt`)),
      },
    });
    expect((screen.getByLabelText("Attachments") as HTMLInputElement).files?.length).toBe(9);
    fireEvent.click(screen.getByRole("button", { name: "Create run" }));

    expect((await screen.findByRole("alert")).textContent).toContain("no more than 8");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("submits the selected model and attachment in the form data", async () => {
    const { issue, run } = responseRun();
    const providers = [{
      instanceId: "codex-main",
      name: "Codex Main",
      kind: "codex",
      models: [{ id: "gpt-6.1-sol" }],
    }];
    const fetchMock = vi.fn((path: string, init?: RequestInit) => {
      if (path === "/api/projects") {
        return Promise.resolve({ ok: true, json: async () => ({ projects: [{ id: "project-1", name: "Petals" }] }) });
      }
      if (path === "/api/models") {
        return Promise.resolve({ ok: true, json: async () => ({ providers }) });
      }
      if (path === "/api/issues" && init?.method === "POST") {
        return Promise.resolve({ ok: true, json: async () => ({ issue, run }) });
      }
      return Promise.reject(new Error(`Unexpected request: ${path}`));
    });
    const navigate = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(NewIssue, { navigate }));

    await screen.findByRole("option", { name: "gpt-6.1-sol" });
    fireEvent.change(screen.getByLabelText("Issue title"), { target: { value: "Attach a diagram" } });
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Review this image." } });
    fireEvent.change(screen.getByLabelText("T3 project"), { target: { value: "project-1" } });
    fireEvent.change(screen.getByLabelText("Orchestrator model"), {
      target: { value: JSON.stringify({ instanceId: "codex-main", model: "gpt-6.1-sol" }) },
    });
    fireEvent.change(screen.getByLabelText("Attachments"), {
      target: { files: [new File(["image"], "diagram.png", { type: "image/png" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create run" }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/runs/run-1"));
    const submitted = fetchMock.mock.calls[2]?.[1]?.body as FormData;
    expect(submitted.get("title")).toBe("Attach a diagram");
    expect(submitted.get("body")).toBe("Review this image.");
    expect(submitted.get("projectId")).toBe("project-1");
    expect(submitted.get("modelSelection")).toBe(JSON.stringify({ instanceId: "codex-main", model: "gpt-6.1-sol" }));
    expect(submitted.get("attachments")).toBeInstanceOf(File);
  });

  it("loads run-scoped review documents and sends the reviewed identity", async () => {
    const identity = {
      runId: "run-1",
      stageId: "spec",
      actionId: "spec-turn",
      documentId: "doc-1",
      revision: 2,
    };
    const document = {
      ...identity,
      sourceOutputId: "t3:run:message",
      title: "Spec",
      markdown: "# Spec",
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          documents: [{
            ...identity,
            sourceOutputId: "t3:run:message",
            title: "Spec",
          }],
          pendingApproval: {
            stageId: "spec",
            actionId: "approve-spec",
            documentRequired: true,
            document: identity,
          },
        }),
      })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ document }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ run: responseRun().run }) });
    vi.stubGlobal("fetch", fetchMock);

    await api.reviewDocuments("run-1");
    await api.reviewDocument("run-1", "doc-1");
    await api.approve("run-1", "approve-spec", {
      decision: "approve",
      comment: "Reviewed",
      reviewedDocument: identity,
    });

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/runs/run-1/review-documents");
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/runs/run-1/review-documents/doc-1");
    expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toMatchObject({
      reviewedDocument: identity,
    });
  });
});
