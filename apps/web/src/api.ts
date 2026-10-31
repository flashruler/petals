import {
  approvalRequestSchema,
  approvalResponseSchema,
  createIssueRequestSchema,
  createIssueResponseSchema,
  getRunResponseSchema,
  projectsResponseSchema,
  reviewDocumentResponseSchema,
  reviewDocumentsResponseSchema,
  runsResponseSchema,
  stopResponseSchema,
  type ApprovalRequest,
  type CreateIssueRequest,
} from "@petals/contracts";

async function request<T>(
  path: string,
  schema: { parse(value: unknown): T },
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || `Request failed (${response.status})`);
  }
  return schema.parse(await response.json());
}

export const api = {
  projects: () => request("/api/projects", projectsResponseSchema),
  runs: () => request("/api/runs", runsResponseSchema),
  run: (id: string) =>
    request(`/api/runs/${encodeURIComponent(id)}`, getRunResponseSchema),
  reviewDocuments: (runId: string) =>
    request(
      `/api/runs/${encodeURIComponent(runId)}/review-documents`,
      reviewDocumentsResponseSchema,
    ),
  reviewDocument: (runId: string, documentId: string) =>
    request(
      `/api/runs/${encodeURIComponent(runId)}/review-documents/${encodeURIComponent(documentId)}`,
      reviewDocumentResponseSchema,
    ),
  createIssue: (body: CreateIssueRequest) =>
    request(
      "/api/issues",
      createIssueResponseSchema,
      { method: "POST", body: JSON.stringify(createIssueRequestSchema.parse(body)) },
    ),
  approve: (runId: string, actionId: string, body: ApprovalRequest) =>
    request(
      `/api/runs/${encodeURIComponent(runId)}/approvals/${encodeURIComponent(actionId)}`,
      approvalResponseSchema,
      {
        method: "POST",
        body: JSON.stringify(approvalRequestSchema.parse(body)),
      },
    ),
  stop: (runId: string) =>
    request(`/api/runs/${encodeURIComponent(runId)}/stop`, stopResponseSchema, {
      method: "POST",
      body: "{}",
    }),
};
