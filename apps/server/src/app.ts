import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  attachmentSchema,
  approvalRequestSchema,
  createIssueRequestSchema,
  grantPassesRequestSchema,
  modelSelectionSchema,
  reviewDocumentResponseSchema,
  reviewDocumentsResponseSchema,
  type Project,
  type Attachment,
  type ModelsResponse,
  type RunEvent,
} from "@petals/contracts";
import {
  ApprovalReviewError,
  GrantPassesError,
  createEngine,
  pendingReviewDocument,
  project,
} from "@petals/engine";
import type { IssueSource } from "./issue-source.js";
import type { EventStoreHandle } from "./db/store.js";

type RuntimeWithProjects = {
  listProjects(): Promise<Project[]>;
  listModels(): Promise<ModelsResponse["providers"]>;
  uploadAttachment(input: {
    name: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<Attachment>;
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createApp({
  store,
  engine,
  runtime,
  issueSource,
}: {
  store: EventStoreHandle;
  engine: ReturnType<typeof createEngine>;
  runtime: RuntimeWithProjects;
  issueSource: IssueSource;
}) {
  const app = new Hono();
  const streams = new Set<() => void>();
  const requestTokens = new WeakMap<object, { cancelled: boolean }>();
  const activeTokens = new Set<{ cancelled: boolean }>();
  const inFlightHandlers = new Set<Promise<void>>();
  let acceptingRequests = true;

  app.use("*", async (c, next) => {
    if (!acceptingRequests)
      return c.json({ error: "Server is shutting down." }, 503);
    const token = { cancelled: false };
    requestTokens.set(c, token);
    activeTokens.add(token);
    const handler = next();
    inFlightHandlers.add(handler);
    try {
      await handler;
    } finally {
      requestTokens.delete(c);
      activeTokens.delete(token);
      inFlightHandlers.delete(handler);
    }
  });

  app.use("*", async (c, next) => {
    const host = c.req.header("host");
    if (host && !isLocalHost(host))
      return c.json({ error: "Local requests only." }, 403);
    const origin = c.req.header("origin");
    if (origin && !isLocalOrigin(origin))
      return c.json({ error: "Local requests only." }, 403);
    if (
      c.req.method !== "GET" &&
      c.req.header("sec-fetch-site") === "cross-site"
    )
      return c.json({ error: "Cross-site requests are not allowed." }, 403);
    await next();
  });

  app.get("/api/projects", async (c) => {
    try {
      const projects = await runtime.listProjects();
      ensureActive(c, requestTokens);
      return c.json({ projects });
    } catch {
      ensureActive(c, requestTokens);
      return c.json({ error: "Could not load local projects." }, 502);
    }
  });

  app.get("/api/models", async (c) => {
    try {
      const providers = await runtime.listModels();
      ensureActive(c, requestTokens);
      return c.json({ providers });
    } catch {
      ensureActive(c, requestTokens);
      return c.json({ error: "Could not load models." }, 502);
    }
  });

  app.get("/api/runs", async (c) => {
    const rows = await store.listRuns();
    ensureActive(c, requestTokens);
    const projects = await runtime.listProjects().catch(() => []);
    ensureActive(c, requestTokens);
    const projectNames = new Map(projects.map((item) => [item.id, item.name]));
    return c.json({
      runs: rows.map(({ run, issue }) => ({
        run,
        issueTitle: issue.title,
        projectName: projectNames.get(issue.projectId) ?? issue.projectId,
      })),
    });
  });

  app.get("/api/runs/:id", async (c) => {
    const entry = await store.getRun(c.req.param("id"));
    ensureActive(c, requestTokens);
    if (!entry) return c.json({ error: "Run not found." }, 404);
    const projection = project(entry.events);
    if (!projection) return c.json({ error: "Run not found." }, 404);
    return c.json({
      run: projection.run,
      issue: projection.issue,
      pipeline: projection.pipeline,
      events: entry.events,
    });
  });

  app.get("/api/runs/:id/review-documents", async (c) => {
    const entry = await store.getRun(c.req.param("id"));
    ensureActive(c, requestTokens);
    if (!entry || !project(entry.events))
      return c.json({ error: "Run not found." }, 404);
    return c.json(
      reviewDocumentsResponseSchema.parse({
        documents: entry.events.flatMap((event) =>
          event.type === "review.document.captured"
            ? [
                {
                  runId: event.runId,
                  documentId: event.documentId,
                  sourceOutputId: event.sourceOutputId,
                  stageId: event.stageId,
                  actionId: event.actionId,
                  title: event.title,
                  revision: event.revision,
                },
              ]
            : [],
        ),
        pendingApproval: pendingReviewDocument(entry.events),
      }),
    );
  });

  app.get("/api/runs/:id/review-documents/:documentId", async (c) => {
    const entry = await store.getRun(c.req.param("id"));
    ensureActive(c, requestTokens);
    if (!entry || !project(entry.events))
      return c.json({ error: "Run not found." }, 404);
    const found = entry.events.find(
      (event) =>
        event.type === "review.document.captured" &&
        event.documentId === c.req.param("documentId"),
    );
    if (!found || found.type !== "review.document.captured")
      return c.json({ error: "Review document not found." }, 404);
    return c.json(
      reviewDocumentResponseSchema.parse({
        document: {
          runId: found.runId,
          documentId: found.documentId,
          sourceOutputId: found.sourceOutputId,
          stageId: found.stageId,
          actionId: found.actionId,
          title: found.title,
          revision: found.revision,
          markdown: found.markdown,
        },
      }),
    );
  });

  app.post(
    "/api/issues",
    bodyLimit({
      maxSize: 100 * 1024 * 1024,
      onError: (c) => c.json({ error: "Request body is too large." }, 413),
    }),
    async (c) => {
      const contentType = c.req.header("content-type") ?? "";
      let parsed: ReturnType<typeof createIssueRequestSchema.parse>;
      let attachments: Attachment[] = [];
      let files: File[] = [];
      if (contentType.toLowerCase().startsWith("multipart/form-data")) {
        const form = await parseFormData(c.req.raw);
        const fields: Record<string, string> = {};
        for (const [key, value] of form.entries()) {
          if (key === "attachments") {
            if (typeof value === "string")
              throw new ApiError(400, "Invalid request body.");
            files.push(value);
          } else {
            if (!["title", "body", "projectId", "modelSelection"].includes(key))
              throw new ApiError(400, "Invalid request body.");
            if (typeof value !== "string" || key in fields)
              throw new ApiError(400, "Invalid request body.");
            fields[key] = value;
          }
        }
        if (files.length > 8) throw new ApiError(400, "Too many attachments.");
        if (fields.modelSelection !== undefined) {
          let selection: unknown;
          try {
            selection = JSON.parse(fields.modelSelection);
          } catch {
            throw new ApiError(400, "Invalid request body.");
          }
          const parsedSelection = modelSelectionSchema
            .strict()
            .safeParse(selection);
          if (!parsedSelection.success)
            throw new ApiError(400, "Invalid request body.");
          const requestValues: Record<string, unknown> = { ...fields };
          requestValues.modelSelection = parsedSelection.data;
          const validated = createIssueRequestSchema
            .strict()
            .safeParse(requestValues);
          if (!validated.success)
            throw new ApiError(400, "Invalid request body.");
          parsed = validated.data;
        } else {
          const validated = createIssueRequestSchema.strict().safeParse(fields);
          if (!validated.success)
            throw new ApiError(400, "Invalid request body.");
          parsed = validated.data;
        }
        if (parsed.modelSelection) {
          let providers: ModelsResponse["providers"];
          try {
            providers = await runtime.listModels();
          } catch {
            ensureActive(c, requestTokens);
            return c.json({ error: "Could not load models." }, 502);
          }
          ensureActive(c, requestTokens);
          if (!modelIsListed(parsed.modelSelection, providers))
            throw new ApiError(400, "Model not available.");
        }
      } else {
        parsed = await parseIssueBody(c.req.raw);
        if (parsed.modelSelection) {
          let providers: ModelsResponse["providers"];
          try {
            providers = await runtime.listModels();
          } catch {
            ensureActive(c, requestTokens);
            return c.json({ error: "Could not load models." }, 502);
          }
          ensureActive(c, requestTokens);
          if (!modelIsListed(parsed.modelSelection, providers))
            throw new ApiError(400, "Model not available.");
        }
      }
      ensureActive(c, requestTokens);
      const projects = await runtime.listProjects().catch(() => []);
      ensureActive(c, requestTokens);
      if (!projects.some((item) => item.id === parsed.projectId))
        return c.json({ error: "Project not found." }, 400);
      try {
        for (const file of files) {
          attachments.push(
            attachmentSchema.parse(
              await runtime.uploadAttachment({
                name: file.name,
                mimeType: file.type || "application/octet-stream",
                bytes: new Uint8Array(await file.arrayBuffer()),
              }),
            ),
          );
          ensureActive(c, requestTokens);
        }
      } catch (error) {
        ensureActive(c, requestTokens);
        if (isClientUploadError(error))
          throw new ApiError(400, "Attachment is too large.");
        throw new ApiError(502, "Could not upload attachments.");
      }
      const issue = await issueSource.create({
        ...parsed,
        ...(attachments.length ? { attachments } : {}),
      });
      ensureActive(c, requestTokens);
      const run = await engine.startRun(issue);
      ensureActive(c, requestTokens);
      return c.json({ issue, run }, 201);
    },
  );

  app.post("/api/runs/:id/approvals/:actionId", async (c) => {
    const runId = c.req.param("id");
    const actionId = c.req.param("actionId");
    const entry = await store.getRun(runId);
    ensureActive(c, requestTokens);
    if (!entry) return c.json({ error: "Run not found." }, 404);
    const parsed = await parseBody(c.req.raw, approvalRequestSchema.strict());
    ensureActive(c, requestTokens);
    try {
      await engine.approve(runId, actionId, parsed);
    } catch (error) {
      ensureActive(c, requestTokens);
      if (error instanceof ApprovalReviewError)
        throw new ApiError(409, error.message);
      throw new ApiError(409, "Approval is not currently awaited.");
    }
    ensureActive(c, requestTokens);
    const updated = await store.getRun(runId);
    if (!updated) return c.json({ error: "Run not found." }, 404);
    const projection = project(updated.events);
    return c.json({ run: projection!.run });
  });

  app.post("/api/runs/:id/tasks/:task/passes", async (c) => {
    const runId = c.req.param("id");
    const rawTask = c.req.param("task");
    const task = Number(rawTask);
    if (!/^\d+$/.test(rawTask) || !Number.isSafeInteger(task) || task < 1)
      throw new ApiError(400, "Invalid task number.");
    if (!(await store.getRun(runId)))
      return c.json({ error: "Run not found." }, 404);
    ensureActive(c, requestTokens);
    const { passes } = await parseBody(
      c.req.raw,
      grantPassesRequestSchema.strict(),
    );
    ensureActive(c, requestTokens);
    try {
      await engine.grantPasses(runId, task, passes);
    } catch (error) {
      ensureActive(c, requestTokens);
      if (error instanceof GrantPassesError)
        throw new ApiError(409, error.message);
      throw error;
    }
    ensureActive(c, requestTokens);
    const updated = await store.getRun(runId);
    if (!updated) return c.json({ error: "Run not found." }, 404);
    const projection = project(updated.events);
    return c.json({ run: projection!.run });
  });

  app.post("/api/runs/:id/stop", async (c) => {
    const runId = c.req.param("id");
    if (!(await store.getRun(runId)))
      return c.json({ error: "Run not found." }, 404);
    ensureActive(c, requestTokens);
    if (c.req.header("content-type"))
      await parseBody(c.req.raw, emptyObjectSchema);
    ensureActive(c, requestTokens);
    await engine.stop(runId);
    ensureActive(c, requestTokens);
    const updated = await store.getRun(runId);
    return c.json({ run: updated!.run });
  });

  app.get("/api/runs/:id/events", async (c) => {
    const runId = c.req.param("id");
    if (!(await store.getRun(runId)))
      return c.json({ error: "Run not found." }, 404);
    ensureActive(c, requestTokens);
    const rawLastId = c.req.header("last-event-id") ?? "0";
    const parsedLastId = /^\d+$/.test(rawLastId) ? Number(rawLastId) : 0;
    const startSeq = Number.isSafeInteger(parsedLastId) ? parsedLastId : 0;
    const encoder = new TextEncoder();
    let cancelStream = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let lastSeq = startSeq;
        let replayFinished = false;
        let stopped = false;
        let pending: RunEvent[] = [];
        let unsubscribe = () => {};
        const cleanup = () => {
          if (stopped) return;
          stopped = true;
          unsubscribe();
          streams.delete(cleanup);
          c.req.raw.signal.removeEventListener("abort", cleanup);
          try {
            controller.close();
          } catch {
            /* Response reader already closed. */
          }
        };
        cancelStream = cleanup;
        const emit = (event: RunEvent) => {
          if (stopped || event.seq <= lastSeq) return;
          lastSeq = event.seq;
          controller.enqueue(
            encoder.encode(
              `id: ${event.seq}\ndata: ${JSON.stringify(event)}\n\n`,
            ),
          );
        };
        unsubscribe = engine.subscribe(runId, (event) => {
          if (replayFinished) emit(event);
          else pending.push(event);
        });
        streams.add(cleanup);
        c.req.raw.signal.addEventListener("abort", cleanup, { once: true });
        void (async () => {
          try {
            const replay = await store.list(runId);
            if (lastSeq > (replay.at(-1)?.seq ?? 0)) lastSeq = 0;
            for (const event of replay) emit(event);
            replayFinished = true;
            pending.sort((left, right) => left.seq - right.seq);
            for (const event of pending) emit(event);
            pending = [];
          } catch {
            cleanup();
            if (!stopped) controller.error(new Error("Event stream failed."));
          }
        })();
      },
      cancel() {
        cancelStream();
      },
    });
    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  });

  app.onError((error, c) => {
    if (error instanceof ApiError)
      return c.json(
        { error: error.message },
        error.status as ContentfulStatusCode,
      );
    if (error instanceof SyntaxError)
      return c.json({ error: "Invalid JSON body." }, 400);
    return c.json({ error: "Request failed." }, 500);
  });
  app.notFound((c) => c.json({ error: "Not found." }, 404));

  return {
    app,
    stopAcceptingRequests() {
      acceptingRequests = false;
      for (const token of activeTokens) token.cancelled = true;
    },
    async waitForRequests(timeoutMs = 1_000) {
      if (inFlightHandlers.size === 0) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const drained = Promise.allSettled(inFlightHandlers).then(() => true);
      const timedOut = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });
      try {
        return await Promise.race([drained, timedOut]);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    closeStreams() {
      for (const close of streams) close();
    },
  };
}

const emptyObjectSchema = createIssueRequestSchema.pick({}).strict();

async function parseBody<T>(
  request: Request,
  schema: {
    safeParse(value: unknown): { success: true; data: T } | { success: false };
  },
): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, "Invalid JSON body.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new ApiError(400, "Invalid request body.");
  return parsed.data;
}

async function parseFormData(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw new ApiError(400, "Invalid multipart body.");
  }
}

async function parseIssueBody(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError(400, "Invalid JSON body.");
  }
  if (body && typeof body === "object" && "modelSelection" in body) {
    const selection = modelSelectionSchema
      .strict()
      .safeParse(body.modelSelection);
    if (!selection.success) throw new ApiError(400, "Invalid request body.");
  }
  const parsed = createIssueRequestSchema.strict().safeParse(body);
  if (!parsed.success) throw new ApiError(400, "Invalid request body.");
  return parsed.data;
}

function modelIsListed(
  selection: { instanceId: string; model: string },
  providers: ModelsResponse["providers"],
) {
  return providers.some(
    (provider) =>
      provider.instanceId === selection.instanceId &&
      provider.models.some((model) => model.id === selection.model),
  );
}

function isClientUploadError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const tagged = error as {
    clientError?: unknown;
    code?: unknown;
    name?: unknown;
  };
  return (
    tagged.name === "T3ClientError" ||
    tagged.clientError === true ||
    tagged.code === "ATTACHMENT_TOO_LARGE" ||
    tagged.name === "AttachmentSizeError"
  );
}

function ensureActive(
  context: object,
  tokens: WeakMap<object, { cancelled: boolean }>,
) {
  if (tokens.get(context)?.cancelled)
    throw new ApiError(503, "Request cancelled during server shutdown.");
}

function isLocalHost(value: string) {
  try {
    return ["localhost", "127.0.0.1", "::1"].includes(
      new URL(`http://${value}`).hostname.replace(/^\[|\]$/g, ""),
    );
  } catch {
    return false;
  }
}

function isLocalOrigin(value: string) {
  try {
    return isLocalHost(new URL(value).host);
  } catch {
    return false;
  }
}
