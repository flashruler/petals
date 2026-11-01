import {
  projectSchema,
  type Attachment,
  type ModelsResponse,
  type Project,
  type TaskProgress,
} from "@petals/contracts";
import {
  deliveryMarker,
  type AgentRuntime,
  type DeliveryReceipt,
  type DeliveryReconciliation,
  type ThreadLookup,
} from "@petals/engine";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { resolve } from "node:path";
import {
  authenticateT3OAuth,
  forgetT3OAuthToken,
  type T3OAuthOptions,
} from "./oauth.js";

const execFile = promisify(execFileCallback);
const protocolVersion = "2025-06-18";
const activeStatuses = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);
const terminalStatuses = new Set([
  "idle",
  "completed",
  "failed",
  "interrupted",
  "cancelled",
  "rolled_back",
]);

type Json = Record<string, unknown>;
type RpcResponse = { result?: Json; error?: Json };
type McpCallResult = {
  isError?: boolean;
  structuredContent?: unknown;
  content?: Array<{ type?: string; text?: string }>;
};
type ThreadRead = {
  thread: Json;
  items: Json[];
  hasMore?: unknown;
  nextPosition?: unknown;
};

class T3ShapeError extends Error {}

export class T3ClientError extends Error {
  readonly status = 400;

  constructor(message: string) {
    super(message);
    this.name = "T3ClientError";
  }
}

export type T3RuntimeOptions = {
  /** Test hooks; production defaults read the local T3 runtime file and issue a 1 day mcp-client session. */
  origin?: string;
  homeDir?: string;
  fetcher?: typeof fetch;
  mintToken?: () => Promise<string>;
  execFile?: (file: string, args: string[]) => Promise<string>;
  readFile?: (path: string, encoding: BufferEncoding) => Promise<string>;
  waitTimeoutMs?: number;
  /** Runtime factory fixtures retain the CLI default; live server composition opts into OAuth. */
  authMode?: "oauth" | "cli";
  oauthFetcher?: typeof fetch;
  onAuthorize?: T3OAuthOptions["onAuthorize"];
  oauthTimeoutMs?: number;
  oauthCachePath?: string;
  signal?: AbortSignal;
};

function record(value: unknown): Json {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
}

function requireRecord(value: unknown, description: string): Json {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new T3ShapeError(`T3 returned an invalid ${description}.`);
  return value as Json;
}

function requireArray(value: unknown, description: string): Json[] {
  if (
    !Array.isArray(value) ||
    value.some(
      (item) =>
        item === null || typeof item !== "object" || Array.isArray(item),
    )
  )
    throw new T3ShapeError(`T3 returned an invalid ${description}.`);
  return value as Json[];
}

function requireString(value: unknown, description: string): string {
  if (typeof value !== "string" || value.length === 0)
    throw new T3ShapeError(`T3 returned an invalid ${description}.`);
  return value;
}

function requireOwn(row: Json, key: string, description: string): unknown {
  if (!Object.hasOwn(row, key))
    throw new T3ShapeError(`T3 returned an invalid ${description}.`);
  return row[key];
}

function validateProjectPage(value: unknown): { page: Json; projects: Json[] } {
  const page = requireRecord(value, "project page");
  const projects = requireArray(page.projects, "project array");
  for (const project of projects) {
    requireString(project.id, "project id");
    requireString(project.title, "project title");
    const workspaceRoot = requireOwn(
      project,
      "workspaceRoot",
      "project workspace path",
    );
    if (workspaceRoot !== null && typeof workspaceRoot !== "string")
      throw new T3ShapeError("T3 returned an invalid project workspace path.");
  }
  return { page, projects };
}

function validateThreadRow(value: unknown): Json {
  const thread = requireRecord(value, "thread row");
  requireString(thread.threadId, "thread id");
  requireString(requireOwn(thread, "title", "thread title"), "thread title");
  const parentThreadId = requireOwn(
    thread,
    "parentThreadId",
    "thread parent identity",
  );
  if (
    parentThreadId !== null &&
    (typeof parentThreadId !== "string" || parentThreadId.length === 0)
  )
    throw new T3ShapeError("T3 returned an invalid thread parent identity.");
  validateStatus(thread.status, "thread status");
  return thread;
}

function validateStatus(value: unknown, description: string): string {
  const status = requireString(value, description);
  if (!activeStatuses.has(status) && !terminalStatuses.has(status))
    throw new T3ShapeError(`T3 returned an unknown ${description}.`);
  return status;
}

function validateThreadSnapshot(value: unknown, threadId: string): Json {
  const thread = requireRecord(value, "thread snapshot");
  if (requireString(thread.threadId, "thread id") !== threadId)
    throw new T3ShapeError("T3 returned a different thread than requested.");
  requireString(thread.projectId, "thread project id");
  validateStatus(thread.status, "thread status");
  const branch = requireOwn(thread, "branch", "thread branch");
  if (branch !== null && (typeof branch !== "string" || branch.length === 0))
    throw new T3ShapeError("T3 returned an invalid thread branch.");
  const activeRunId = requireOwn(
    thread,
    "activeRunId",
    "thread active run identity",
  );
  if (
    activeRunId !== null &&
    (typeof activeRunId !== "string" || activeRunId.length === 0)
  )
    throw new T3ShapeError(
      "T3 returned an invalid thread active run identity.",
    );
  const pendingRequestCount = thread.pendingRequestCount;
  if (!Number.isInteger(pendingRequestCount) || Number(pendingRequestCount) < 0)
    throw new T3ShapeError("T3 returned an invalid pending request count.");
  return thread;
}

function validateHistoryItem(value: unknown): Json {
  const item = requireRecord(value, "thread item");
  if (!Number.isInteger(item.position) || Number(item.position) < 0)
    throw new T3ShapeError("T3 returned an invalid thread item position.");
  requireString(item.itemId, "thread item id");
  const type = requireString(item.type, "thread item type");
  if (type === "user_message" || type === "assistant_message") {
    const runId = requireOwn(item, "runId", "message run id");
    const messageId = requireOwn(item, "messageId", "message id");
    const text = requireOwn(item, "text", "message text");
    if (
      (runId !== null && (typeof runId !== "string" || !runId)) ||
      (messageId !== null && (typeof messageId !== "string" || !messageId)) ||
      (text !== null && typeof text !== "string") ||
      typeof item.textTruncated !== "boolean"
    )
      throw new T3ShapeError("T3 returned an invalid message item.");
    if (
      item.textTruncated &&
      (!Number.isInteger(item.nextTextOffset) ||
        Number(item.nextTextOffset) < 0)
    )
      throw new T3ShapeError(
        "T3 returned an invalid message text continuation.",
      );
  }
  return item;
}

function textValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function safeMessage(value: unknown, tokens: Set<string>): string {
  const message = value instanceof Error ? value.message : String(value);
  return [...tokens]
    .sort((left, right) => right.length - left.length)
    .reduce(
      (redacted, token) => redacted.replaceAll(token, "[REDACTED]"),
      message,
    )
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");
}

function validateT3Origin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("T3 server origin must be a loopback HTTP(S) origin.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const ipv = isIP(hostname);
  const loopback =
    hostname === "localhost" ||
    (ipv === 4 && hostname.split(".")[0] === "127") ||
    (ipv === 6 && hostname === "::1");
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    !loopback ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error("T3 server origin must be a loopback HTTP(S) origin.");
  return url.origin;
}

export function parseShipProgress(contents: string): TaskProgress[] {
  const tasks: TaskProgress[] = [];
  for (const match of contents.matchAll(
    /^Task (\d+) · pass ([1-3]) of 3 · (pending|in progress|accepted|exhausted|skipped)$/gm,
  )) {
    tasks.push({
      task: Number(match[1]),
      pass: Number(match[2]),
      status: match[3] as TaskProgress["status"],
    });
  }
  return tasks;
}

function parseSse(body: string): unknown[] {
  return body.split(/\r?\n\r?\n/).flatMap((event) => {
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return [];
    try {
      return [JSON.parse(data) as unknown];
    } catch {
      return [];
    }
  });
}

function parseRpcBody(
  contentType: string,
  body: string,
  id: number,
): RpcResponse {
  const messages = contentType.includes("text/event-stream")
    ? parseSse(body)
    : [JSON.parse(body) as unknown];
  const response = messages.map(record).find((message) => message.id === id);
  if (!response) throw new Error("T3 returned no matching MCP response.");
  if (response.error) return { error: record(response.error) };
  return response as RpcResponse;
}

function toolValue(result: McpCallResult, tokens: Set<string>): unknown {
  if (result.isError) {
    const detail = result.content
      ?.filter((item) => item.type === "text")
      .map((item) => item.text ?? "")
      .join("\n");
    throw new Error(safeMessage(detail || "T3 tool call failed.", tokens));
  }
  if (result.structuredContent !== undefined) return result.structuredContent;
  const content = result.content?.find((item) => item.type === "text")?.text;
  if (content) {
    try {
      return JSON.parse(content) as unknown;
    } catch {
      return content;
    }
  }
  return result;
}

function pageContinuation(
  page: Json,
):
  | { status: "next"; cursor: number }
  | { status: "done" }
  | { status: "incomplete" } {
  if (!Object.hasOwn(page, "nextCursor")) return { status: "incomplete" };
  if (page.hasMore !== undefined && typeof page.hasMore !== "boolean")
    return { status: "incomplete" };
  if (page.nextCursor === null)
    return page.hasMore === true
      ? { status: "incomplete" }
      : { status: "done" };
  if (
    typeof page.nextCursor !== "number" ||
    !Number.isInteger(page.nextCursor) ||
    page.nextCursor < 0
  )
    return { status: "incomplete" };
  if (page.hasMore === false) return { status: "incomplete" };
  return { status: "next", cursor: page.nextCursor };
}

/** Factory mints the process-local bearer before returning the adapter. */
export async function createT3Runtime(options: T3RuntimeOptions = {}): Promise<
  AgentRuntime & {
    listProjects(): Promise<Project[]>;
    listModels(): Promise<ModelsResponse["providers"]>;
    uploadAttachment(input: {
      name: string;
      mimeType: string;
      bytes: Uint8Array;
    }): Promise<Attachment>;
    archiveThread(threadId: string): Promise<void>;
  }
> {
  const homeDir = options.homeDir ?? homedir();
  const execute =
    options.execFile ??
    (async (file, args) =>
      (await execFile(file, args, { encoding: "utf8", maxBuffer: 2_000_000 }))
        .stdout);
  const read =
    options.readFile ?? (async (path, encoding) => readFile(path, encoding));
  const cliPath = resolve(homeDir, ".t3/bin/t3");
  const mint =
    options.mintToken ??
    (async () =>
      (
        await execute(cliPath, [
          "auth",
          "session",
          "issue",
          "--subject",
          "mcp-client",
          "--token-only",
          "--ttl",
          "1d",
        ])
      ).trim());
  let configuredOrigin = options.origin;
  if (!configuredOrigin) {
    try {
      const runtime = JSON.parse(
        await read(
          resolve(homeDir, ".t3/userdata/server-runtime.json"),
          "utf8",
        ),
      ) as Json;
      configuredOrigin = textValue(runtime.origin);
    } catch {
      throw new Error(
        "Could not read the T3 server origin from server-runtime.json.",
      );
    }
  }
  if (!configuredOrigin)
    throw new Error("T3 server-runtime.json has no origin.");
  const origin = validateT3Origin(configuredOrigin);
  const authMode = options.authMode ?? "cli";
  if (authMode !== "oauth" && authMode !== "cli")
    throw new Error("T3 auth mode must be 'oauth' or 'cli'.");
  let tokenValue: string;
  if (authMode === "oauth") {
    tokenValue = await authenticateT3OAuth(origin, {
      fetcher: options.oauthFetcher ?? options.fetcher,
      onAuthorize: options.onAuthorize,
      timeoutMs: options.oauthTimeoutMs,
      cachePath: options.oauthCachePath,
      signal: options.signal,
    });
  } else {
    try {
      tokenValue = (await mint()).trim();
    } catch {
      throw new Error(
        "Could not authenticate with T3 using the CLI. Check that T3 is running and retry.",
      );
    }
  }
  if (!tokenValue)
    throw new Error("The t3 CLI returned an empty mcp-client token.");
  let token = tokenValue;
  const tokens = new Set([token]);

  const fetcher = options.fetcher ?? fetch;
  let sessionId: string | undefined;
  let initialized = false;
  let ensureInitialized = async () => {};
  let requestId = 0;
  const endpoint = `${origin}/mcp`;

  const rpc = async (
    method: string,
    params?: Json,
    notification = false,
  ): Promise<RpcResponse | undefined> => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = notification ? undefined : ++requestId;
      const request = {
        jsonrpc: "2.0",
        ...(id === undefined ? {} : { id }),
        method,
        ...(params ? { params } : {}),
      };
      let response: Response;
      try {
        response = await fetcher(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/json, text/event-stream",
            "Content-Type": "application/json",
            ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
          },
          body: JSON.stringify(request),
        });
      } catch (error) {
        throw new Error(`T3 MCP request failed: ${safeMessage(error, tokens)}`);
      }
      sessionId ??= response.headers.get("mcp-session-id") ?? undefined;
      if (response.status === 401 && attempt === 0) {
        if (authMode === "oauth") {
          if (options.oauthCachePath)
            await forgetT3OAuthToken(options.oauthCachePath);
          throw new Error(
            "T3 OAuth session expired; restart Petals and approve access again.",
          );
        }
        try {
          token = (await mint()).trim();
        } catch {
          throw new Error(
            "T3 rejected the session and a replacement token could not be minted.",
          );
        }
        if (!token)
          throw new Error(
            "T3 rejected the session and token minting returned empty.",
          );
        tokens.add(token);
        sessionId = undefined;
        initialized = false;
        if (method !== "initialize" && method !== "notifications/initialized")
          await ensureInitialized();
        continue;
      }
      if (!response.ok && response.status !== 202)
        throw new Error(`T3 MCP request failed with HTTP ${response.status}.`);
      if (notification || response.status === 202) return undefined;
      const body = await response.text();
      if (!body) throw new Error("T3 returned an empty MCP response.");
      const parsed = parseRpcBody(
        response.headers.get("content-type") ?? "",
        body,
        id!,
      );
      if (parsed.error)
        throw new Error(
          `T3 MCP ${method} failed: ${safeMessage(JSON.stringify(parsed.error), tokens)}`,
        );
      return parsed;
    }
    throw new Error("T3 session renewal failed.");
  };

  ensureInitialized = async () => {
    if (initialized) return;
    await rpc("initialize", {
      protocolVersion,
      capabilities: {},
      clientInfo: { name: "petals", version: "0.0.0" },
    });
    await rpc("notifications/initialized", undefined, true);
    initialized = true;
  };

  const callTool = async (name: string, args: Json): Promise<unknown> => {
    await ensureInitialized();
    const response = await rpc("tools/call", { name, arguments: args });
    return toolValue(record(record(response).result) as McpCallResult, tokens);
  };

  const readThread = async (
    threadId: string,
    args: Json = {},
  ): Promise<ThreadRead> => {
    const result = requireRecord(
      await callTool("t3_thread_read", {
        threadId,
        view: "messages",
        limit: 100,
        runLimit: 100,
        maxCharsPerItem: 4000,
        ...args,
      }),
      "thread read response",
    );
    const thread = validateThreadSnapshot(result.thread, threadId);
    const items = requireArray(result.items, "thread item array").map(
      validateHistoryItem,
    );
    return { ...result, thread, items } as ThreadRead;
  };

  const readHistory = async (
    threadId: string,
  ): Promise<{ thread: Json; items: Json[]; complete: boolean }> => {
    const items: Json[] = [];
    let thread: Json = {};
    let afterPosition: number | undefined;
    const seenCursors = new Set<number>();
    for (;;) {
      const pageArgs: Json = {};
      if (afterPosition !== undefined) pageArgs.afterPosition = afterPosition;
      let page: ThreadRead;
      try {
        page = await readThread(threadId, pageArgs);
      } catch (error) {
        if (error instanceof T3ShapeError)
          return { thread, items, complete: false };
        throw error;
      }
      if (
        Object.keys(thread).length > 0 &&
        (page.thread.projectId !== thread.projectId ||
          page.thread.branch !== thread.branch)
      )
        return { thread, items, complete: false };
      let previousPosition = afterPosition ?? -1;
      for (const item of page.items) {
        if (Number(item.position) <= previousPosition)
          return { thread, items, complete: false };
        previousPosition = Number(item.position);
      }
      thread = page.thread;
      items.push(...page.items);
      if (
        typeof page.hasMore !== "boolean" ||
        !Object.hasOwn(page, "nextPosition")
      )
        return { thread, items, complete: false };
      if (page.hasMore && page.items.length === 0)
        return { thread, items, complete: false };
      if (page.hasMore === false) {
        const nextPosition = page.nextPosition;
        if (
          nextPosition !== null &&
          (typeof nextPosition !== "number" ||
            !Number.isInteger(nextPosition) ||
            nextPosition < 0)
        )
          return { thread, items, complete: false };
        return { thread, items, complete: true };
      }
      if (
        typeof page.nextPosition !== "number" ||
        !Number.isInteger(page.nextPosition) ||
        page.nextPosition < 0 ||
        seenCursors.has(page.nextPosition) ||
        (afterPosition !== undefined && page.nextPosition <= afterPosition)
      )
        return { thread, items, complete: false };
      seenCursors.add(page.nextPosition);
      afterPosition = page.nextPosition;
    }
  };

  const fullItemText = async (
    threadId: string,
    item: Json,
  ): Promise<string | null> => {
    let text = textValue(item.text);
    let truncated = item.textTruncated === true;
    if (text === undefined && !truncated) return null;
    text ??= "";
    const itemId = textValue(item.itemId);
    let offset = item.nextTextOffset;
    const seenOffsets = new Set<unknown>();
    while (truncated) {
      if (
        !itemId ||
        offset === null ||
        offset === undefined ||
        seenOffsets.has(offset)
      )
        return null;
      seenOffsets.add(offset);
      let continuation: ThreadRead;
      try {
        continuation = await readThread(threadId, {
          limit: 1,
          itemId,
          textOffset: offset,
        });
      } catch {
        return null;
      }
      const piece = continuation.items?.find(
        (candidate) => candidate.itemId === itemId,
      );
      if (!piece) return null;
      const nextText = textValue(piece.text);
      truncated = piece.textTruncated === true;
      if (nextText === undefined && !truncated) return null;
      if (nextText !== undefined)
        text = nextText.startsWith(text) ? nextText : text + nextText;
      offset = piece.nextTextOffset;
    }
    return text;
  };

  const readAllText = async (
    threadId: string,
    items: Json[],
    predicate: (item: Json) => boolean,
  ): Promise<Array<{ item: Json; text: string }> | null> => {
    const result: Array<{ item: Json; text: string }> = [];
    for (const item of items) {
      if (!predicate(item)) continue;
      const text = await fullItemText(threadId, item);
      if (text === null) return null;
      result.push({ item, text });
    }
    return result;
  };

  const listProjectPages = async (): Promise<Json[]> => {
    const projects: Json[] = [];
    let cursor: number | undefined;
    const cursors = new Set<number>();
    const projectIds = new Set<string>();
    for (;;) {
      const args: Json = { limit: 100 };
      if (cursor !== undefined) args.cursor = cursor;
      const { page, projects: pageProjects } = validateProjectPage(
        await callTool("t3_project_list", args),
      );
      for (const project of pageProjects) {
        const projectId = String(project.id);
        if (projectIds.has(projectId))
          throw new Error("T3 project listing returned a duplicate project.");
        projectIds.add(projectId);
      }
      projects.push(...pageProjects);
      const continuation = pageContinuation(page);
      if (continuation.status === "done") return projects;
      if (continuation.status === "incomplete")
        throw new Error("T3 project listing is incomplete.");
      if (cursors.has(continuation.cursor))
        throw new Error("T3 project listing returned a repeated cursor.");
      cursors.add(continuation.cursor);
      cursor = continuation.cursor;
    }
  };

  const runtime: AgentRuntime & {
    listProjects(): Promise<Project[]>;
    listModels(): Promise<ModelsResponse["providers"]>;
    uploadAttachment(input: {
      name: string;
      mimeType: string;
      bytes: Uint8Array;
    }): Promise<Attachment>;
    archiveThread(threadId: string): Promise<void>;
  } = {
    async listProjects() {
      const projects = await listProjectPages();
      return projects.map((project) =>
        projectSchema.parse({
          id: project.id,
          name: project.title,
          ...(typeof project.workspaceRoot === "string"
            ? { path: project.workspaceRoot }
            : {}),
        }),
      );
    },

    async listModels() {
      const capabilities = requireRecord(
        await callTool("orchestrator_capabilities", {}),
        "orchestrator capabilities",
      );
      return requireArray(capabilities.providers, "provider array")
        .map(record)
        .filter(
          (provider) =>
            Array.isArray(provider.constraints) &&
            provider.constraints.length === 0 &&
            Array.isArray(provider.models) &&
            provider.models.length > 0,
        )
        .map((provider) => ({
          instanceId: requireString(
            provider.providerInstanceId,
            "provider instance id",
          ),
          name:
            textValue(provider.displayName) ||
            requireString(provider.driverKind, "provider kind"),
          kind: requireString(provider.driverKind, "provider kind"),
          models: (provider.models as Json[]).map((model) => {
            const row = record(model);
            const id = requireString(row.id, "model id");
            const label = textValue(row.label);
            return { id, ...(label ? { label } : {}) };
          }),
        }));
    },

    async uploadAttachment({ name, mimeType, bytes }) {
      const type = /^(image\/(gif|jpeg|png|webp))$/i.test(mimeType)
        ? "image"
        : "file";
      const maxBytes = type === "image" ? 10 * 1024 * 1024 : 50 * 1024 * 1024;
      if (bytes.byteLength > maxBytes)
        throw new T3ClientError(
          type === "image"
            ? "Images must be 10 MB or smaller."
            : "Files must be 50 MB or smaller.",
        );
      if (bytes.byteLength === 0)
        throw new T3ClientError("Attachments must not be empty.");

      const prepared = requireRecord(
        await callTool("t3_attachment_prepare_upload", {
          upload: { type, name, mimeType, sizeBytes: bytes.byteLength },
        }),
        "attachment upload preparation",
      );
      const attachmentId = requireString(
        prepared.attachmentId,
        "attachment id",
      );
      const relativeUrl = requireString(
        prepared.relativeUrl,
        "attachment upload URL",
      );
      let uploadUrl: URL;
      try {
        uploadUrl = new URL(relativeUrl, origin);
      } catch {
        throw new Error("T3 returned an invalid attachment upload URL.");
      }
      if (
        uploadUrl.origin !== origin ||
        uploadUrl.username ||
        uploadUrl.password ||
        uploadUrl.hash
      )
        throw new Error("T3 returned an unsafe attachment upload URL.");

      // T3's tool documents this signed same-origin URL as upload authorization; keep the MCP bearer off the byte POST.
      let response: Response;
      try {
        response = await fetcher(uploadUrl, {
          method: "POST",
          headers: { "Content-Type": mimeType },
          body: Buffer.from(bytes),
          redirect: "error",
        });
      } catch {
        throw new Error("Could not upload the attachment to T3.");
      }
      if (!response.ok)
        throw new Error(
          `T3 attachment upload failed with HTTP ${response.status}.`,
        );
      return {
        type,
        id: attachmentId,
        name,
        mimeType,
        sizeBytes: bytes.byteLength,
      };
    },

    async launchRun({
      projectId,
      branch,
      title,
      prompt,
      deliveryKey,
      modelSelection,
      attachments,
    }) {
      const projects = await listProjectPages();
      const project = projects.find((candidate) => candidate.id === projectId);
      const workspaceRoot = textValue(project?.workspaceRoot);
      if (!project || !workspaceRoot)
        throw new Error(
          `T3 project ${projectId} is not registered with a workspace path.`,
        );
      let baseRef: string;
      try {
        baseRef = (
          await execute("git", [
            "-C",
            workspaceRoot,
            "branch",
            "--show-current",
          ])
        ).trim();
        if (!baseRef)
          baseRef = (
            await execute("git", ["-C", workspaceRoot, "rev-parse", "HEAD"])
          ).trim();
      } catch {
        throw new Error("Could not resolve the T3 project base revision.");
      }
      const result = record(
        await callTool("t3_thread_launch", {
          projectId,
          title: title ?? branch,
          message: `${prompt}\n\n${deliveryMarker(deliveryKey)}`,
          modelSelection,
          ...(attachments?.length ? { attachments } : {}),
          workspaceStrategy: {
            type: "worktree",
            baseRef,
            branch,
            startFromOrigin: false,
          },
          ...(authMode === "oauth" ? { runtimeMode: "full-access" } : {}),
        }),
      );
      const runId = textValue(result.runId);
      const threadId = textValue(result.threadId);
      if (!runId || !threadId)
        throw new Error("T3 thread launch returned no thread or run identity.");
      const messageId = textValue(result.messageId);
      return {
        threadId,
        receipt: { runId, ...(messageId ? { messageId } : {}) },
      };
    },

    async findThreadByBranch(
      projectId,
      branch,
      title,
    ): Promise<ThreadLookup> {
      const matches: Json[] = [];
      let cursor: number | undefined;
      const seenCursors = new Set<number>();
      const threadIds = new Set<string>();
      for (;;) {
        const args: Json = {
          projectId,
          includeSubagents: true,
          limit: 100,
        };
        if (cursor !== undefined) args.cursor = cursor;
        let page: Json;
        let pageThreads: Json[];
        try {
          page = requireRecord(
            await callTool("t3_thread_list", args),
            "thread page",
          );
          pageThreads = requireArray(page.threads, "thread array").map(
            validateThreadRow,
          );
        } catch (error) {
          if (error instanceof T3ShapeError)
            return {
              status: "ambiguous",
              reason: "T3 thread listing is malformed.",
            };
          throw error;
        }
        for (const thread of pageThreads) {
          const threadId = String(thread.threadId);
          if (threadIds.has(threadId))
            return {
              status: "ambiguous",
              reason: "T3 thread listing returned a duplicate thread.",
            };
          threadIds.add(threadId);
        }
        matches.push(
          // Older runs were launched with the branch as their title.
          ...pageThreads.filter(
            (thread) => thread.title === branch || thread.title === title,
          ),
        );
        const continuation = pageContinuation(page);
        if (continuation.status === "incomplete")
          return {
            status: "ambiguous",
            reason: "T3 thread listing is incomplete.",
          };
        if (continuation.status === "done") break;
        if (seenCursors.has(continuation.cursor))
          return {
            status: "ambiguous",
            reason: "T3 thread listing repeated a cursor.",
          };
        seenCursors.add(continuation.cursor);
        cursor = continuation.cursor;
      }
      const found: Array<{ threadId: string; receipt: DeliveryReceipt }> = [];
      for (const candidate of matches) {
        const threadId = textValue(candidate.threadId);
        if (!threadId) continue;
        const history = await readHistory(threadId);
        if (!history.complete)
          return {
            status: "ambiguous",
            reason: `Thread history for branch ${branch} is incomplete.`,
          };
        if (
          history.thread.projectId !== projectId ||
          history.thread.branch !== branch
        )
          continue;
        const launchItem = [...history.items]
          .filter((item) => item.type === "user_message")
          .sort(
            (left, right) =>
              Number(left.position ?? 0) - Number(right.position ?? 0),
          )[0];
        if (launchItem) {
          try {
            if ((await fullItemText(threadId, launchItem)) === null)
              return {
                status: "ambiguous",
                reason: `Thread ${threadId} has an unreadable launch message.`,
              };
          } catch (error) {
            if (error instanceof T3ShapeError)
              return {
                status: "ambiguous",
                reason: `Thread ${threadId} has an unreadable launch message.`,
              };
            throw error;
          }
        }
        const runId = textValue(launchItem?.runId);
        const messageId = textValue(launchItem?.messageId);
        if (!runId)
          return {
            status: "ambiguous",
            reason: `Thread ${threadId} has no launch receipt.`,
          };
        found.push({
          threadId,
          receipt: { runId, ...(messageId ? { messageId } : {}) },
        });
      }
      if (found.length > 1)
        return {
          status: "ambiguous",
          reason: `More than one T3 thread uses branch ${branch}.`,
        };
      return found[0]
        ? { status: "found", ...found[0] }
        : { status: "not_found" };
    },

    async send(threadId, text, deliveryKey): Promise<DeliveryReceipt> {
      const result = record(
        await callTool("t3_thread_send", {
          threadId,
          message: `${text}\n\n${deliveryMarker(deliveryKey)}`,
          mode: "auto",
        }),
      );
      const runId = textValue(result.runId);
      const messageId = textValue(result.messageId);
      if (!runId || !messageId)
        throw new Error("T3 thread send returned no run or message receipt.");
      return { runId, messageId };
    },

    async reconcileSend(
      threadId,
      deliveryKey,
    ): Promise<DeliveryReconciliation> {
      const history = await readHistory(threadId);
      if (!history.complete)
        return {
          status: "ambiguous",
          reason: "T3 message history is incomplete.",
        };
      let messages: Array<{ item: Json; text: string }> | null;
      try {
        messages = await readAllText(
          threadId,
          history.items,
          (item) => item.type === "user_message",
        );
      } catch (error) {
        if (error instanceof T3ShapeError)
          return {
            status: "ambiguous",
            reason: "T3 message history contains an invalid item.",
          };
        throw error;
      }
      if (!messages)
        return {
          status: "ambiguous",
          reason:
            "T3 contains a user message whose text could not be fully read; marker search is incomplete.",
        };
      const marker = deliveryMarker(deliveryKey);
      const matches = messages.filter(({ text }) => text.includes(marker));
      if (matches.length > 1)
        return {
          status: "ambiguous",
          reason: "T3 contains the delivery marker more than once.",
        };
      const match = matches[0];
      if (!match) return { status: "not_found" };
      const runId = textValue(match.item.runId);
      const messageId = textValue(match.item.messageId);
      if (!runId || !messageId)
        return {
          status: "ambiguous",
          reason: "The marked T3 message has no complete receipt.",
        };
      return { status: "found", receipt: { runId, messageId } };
    },

    async waitForTurn(threadId, runId) {
      for (;;) {
        const wait = requireRecord(
          await callTool("t3_thread_wait", {
            threadId,
            runId,
            timeoutMs: options.waitTimeoutMs ?? 120_000,
          }),
          "thread wait response",
        );
        if (wait.threadId !== threadId || typeof wait.timedOut !== "boolean")
          return {
            runId,
            replyText: "",
            failed: "T3 returned an invalid thread wait response.",
          };
        const returnedRunId = textValue(wait.runId);
        if (!returnedRunId)
          return {
            runId,
            replyText: "",
            failed: "T3 returned no run identity while waiting.",
          };
        if (returnedRunId !== runId)
          return {
            runId: returnedRunId,
            replyText: "",
            failed: `T3 returned run ${returnedRunId} while waiting for exact run ${runId}.`,
          };
        let status: string;
        try {
          status = validateStatus(wait.status, "run status");
        } catch {
          return {
            runId,
            replyText: "",
            failed: "T3 returned an unknown run status while waiting.",
          };
        }
        const history = await readHistory(threadId);
        if (!history.complete)
          return {
            runId,
            replyText: "",
            failed: "T3 thread history is incomplete.",
          };
        const pendingRequest = Number(history.thread.pendingRequestCount) > 0;
        if (pendingRequest)
          return { runId, replyText: "", pendingRequest: true };
        if (activeStatuses.has(status)) continue;
        if (status !== "completed")
          return {
            runId,
            replyText: "",
            failed: `T3 run ended with status ${status ?? "unknown"}.`,
          };
        const assistants = await readAllText(
          threadId,
          history.items.filter(
            (item) => item.runId === runId && item.type === "assistant_message",
          ),
          () => true,
        );
        if (!assistants)
          return {
            runId,
            replyText: "",
            failed: "The exact T3 reply text could not be fully read.",
          };
        const replyText = assistants.at(-1)?.text;
        if (replyText === undefined)
          return {
            runId,
            replyText: "",
            failed: `T3 run ${runId} completed without an assistant reply.`,
          };
        return { runId, replyText };
      }
    },

    async waitUntilThreadIdle(threadId, timeoutMs) {
      const waited = requireRecord(
        await callTool("t3_thread_wait", { threadId, timeoutMs }),
        "thread wait response",
      );
      if (
        waited.threadId !== threadId ||
        typeof waited.timedOut !== "boolean" ||
        (waited.runId !== null &&
          (typeof waited.runId !== "string" || waited.runId.length === 0))
      )
        throw new T3ShapeError("T3 returned an invalid thread wait response.");
      validateStatus(waited.status, "run status");

      const snapshot = await readThread(threadId, {
        limit: 1,
        runLimit: 1,
        maxCharsPerItem: 1,
      });
      const currentRunId = snapshot.thread.activeRunId;
      const status = validateStatus(snapshot.thread.status, "thread status");
      if (typeof currentRunId === "string") {
        if (!activeStatuses.has(status))
          throw new T3ShapeError(
            "T3 reported an active run with a terminal thread status.",
          );
        return { status: "active", runId: currentRunId };
      }
      if (activeStatuses.has(status))
        throw new T3ShapeError(
          "T3 reported an active thread without its current run identity.",
        );
      if (terminalStatuses.has(status)) return { status: "idle" };
      throw new T3ShapeError("T3 could not prove whether the thread is idle.");
    },

    async activeChildren(threadId) {
      const thread = await readThread(threadId, {
        limit: 1,
        runLimit: 1,
        maxCharsPerItem: 1,
      }).then((page) => page.thread);
      const projectId = textValue(thread.projectId);
      if (!projectId)
        throw new Error(`T3 thread ${threadId} has no project identity.`);
      let cursor: number | undefined;
      const seenCursors = new Set<number>();
      const threads: Json[] = [];
      const threadIds = new Set<string>();
      for (;;) {
        const args: Json = {
          projectId,
          includeSubagents: true,
          limit: 100,
        };
        if (cursor !== undefined) args.cursor = cursor;
        let page: Json;
        let pageThreads: Json[];
        try {
          page = requireRecord(
            await callTool("t3_thread_list", args),
            "thread page",
          );
          pageThreads = requireArray(page.threads, "thread array").map(
            validateThreadRow,
          );
        } catch (error) {
          if (error instanceof T3ShapeError)
            throw new Error("T3 child listing is malformed.");
          throw error;
        }
        for (const candidate of pageThreads) {
          const candidateId = String(candidate.threadId);
          if (threadIds.has(candidateId))
            throw new Error("T3 child listing returned a duplicate thread.");
          threadIds.add(candidateId);
        }
        threads.push(...pageThreads);
        const continuation = pageContinuation(page);
        if (continuation.status === "incomplete")
          throw new Error("T3 child listing is incomplete.");
        if (continuation.status === "done") break;
        if (seenCursors.has(continuation.cursor))
          throw new Error("T3 child listing returned a repeated cursor.");
        seenCursors.add(continuation.cursor);
        cursor = continuation.cursor;
      }
      const children = new Map<string, Json[]>();
      for (const candidate of threads) {
        const parentId = textValue(candidate.parentThreadId);
        if (!parentId) continue;
        const childrenOfParent = children.get(parentId) ?? [];
        childrenOfParent.push(candidate);
        children.set(parentId, childrenOfParent);
      }
      const visited = new Set([threadId]);
      const queue = [threadId];
      let count = 0;
      while (queue.length) {
        const parentId = queue.shift()!;
        for (const child of children.get(parentId) ?? []) {
          const childId = textValue(child.threadId);
          if (!childId || visited.has(childId)) continue;
          visited.add(childId);
          queue.push(childId);
          if (activeStatuses.has(String(child.status))) count++;
        }
      }
      return count;
    },

    async configureModel(threadId, selection) {
      await callTool("t3_thread_configure", {
        threadId,
        modelSelection: selection,
      });
      const current = record(
        await callTool("t3_thread_configure", { threadId }),
      );
      const actual = record(current.modelSelection);
      if (
        actual.instanceId !== selection.instanceId ||
        actual.model !== selection.model
      )
        throw new Error(
          "T3 acknowledged the model change but did not report the requested model.",
        );
    },

    async readShipProgress(threadId) {
      const thread = await readThread(threadId, {
        limit: 1,
        runLimit: 1,
        maxCharsPerItem: 1,
      }).then((page) => page.thread);
      const worktreePath = textValue(thread.worktreePath);
      if (!worktreePath)
        throw new Error(`T3 thread ${threadId} has no worktree path.`);
      const gitDir = (
        await execute("git", ["-C", worktreePath, "rev-parse", "--git-dir"])
      ).trim();
      const progressPath = resolve(
        worktreePath,
        gitDir,
        "three-pass-progress.md",
      );
      try {
        return parseShipProgress(await read(progressPath, "utf8"));
      } catch (error) {
        if (record(error).code === "ENOENT") return [];
        throw error;
      }
    },

    async pickInstance(kind, pickerPath) {
      const executable =
        pickerPath === "~"
          ? homeDir
          : pickerPath.startsWith("~/")
            ? resolve(homeDir, pickerPath.slice(2))
            : pickerPath;
      const selection = (await execute(executable, [kind])).trim();
      if (!selection)
        throw new Error("T3 instance picker returned no selection.");
      return selection;
    },

    async interrupt(threadId) {
      await callTool("t3_thread_interrupt", {
        threadId,
        reason: "Petals run stopped.",
      });
    },

    async archiveThread(threadId) {
      await callTool("t3_thread_organize", { threadId, action: "archive" });
    },
  };

  return runtime;
}
