import { describe, expect, it, vi } from "vitest";
import { api } from "../src/api";
import { responseRun } from "./fixtures";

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

    await api.createIssue({ title: " Add a helper ", body: "Details", projectId: "project-1" });
    await api.approve("run-1", "approve-outline", { decision: "changes_requested", comment: "One tweak" });
    await api.stop("run-1");

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/issues");
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ title: "Add a helper", body: "Details", projectId: "project-1" });
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/runs/run-1/approvals/approve-outline");
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ decision: "changes_requested", comment: "One tweak" });
    expect(fetchMock.mock.calls[2]?.[0]).toBe("/api/runs/run-1/stop");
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
