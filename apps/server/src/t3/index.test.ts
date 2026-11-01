import { describe, expect, it } from "vitest";
import { parsePetalsBlock } from "@petals/contracts";
import {
  createT3Runtime,
  parseShipProgress,
  T3ClientError,
} from "../../src/t3/index.js";
import {
  completedThreadRead,
  launchReceipt,
  projectPage,
  sendReceipt,
} from "./fixtures.test-support.js";

type McpRequest = { method: string; params?: Record<string, unknown> };
type ToolResponse = {
  structuredContent?: unknown;
  isError?: boolean;
  content?: unknown[];
};
type TestHistory = Omit<typeof completedThreadRead, "items"> & {
  items: Record<string, unknown>[];
};

function fakeMcp(
  handle: (
    name: string,
    args: Record<string, unknown>,
  ) => ToolResponse | Promise<ToolResponse>,
) {
  return async (_url: string | URL | McpRequest, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as McpRequest & { id?: number };
    if (body.method === "notifications/initialized")
      return new Response(null, { status: 202 });
    const result =
      body.method === "initialize"
        ? {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "T3 Code", version: "0.1.3" },
          }
        : await handle(
            String(body.params?.name),
            (body.params?.arguments as Record<string, unknown>) ?? {},
          );
    return Response.json({ jsonrpc: "2.0", id: body.id, result });
  };
}

describe("T3 adapter", () => {
  it("parses every pass status with its budget and ignores malformed rows", () => {
    expect(
      parseShipProgress(
        [
          "Task 1 · pass 1 of 3 · pending",
          "Task 2 · pass 2 of 3 · in progress",
          "Task 3 · pass 3 of 3 · accepted",
          "Task 4 · pass 1 of 3 · exhausted",
          "Task 5 · pass 1 of 3 · skipped",
          "Task 6 · pass 4 of 5 · pending",
          "Task 7 · pass four of five · pending",
          "Task 0 · pass 1 of 3 · pending",
          "Task 8 · pass 0 of 3 · pending",
          "Task 9 · pass 1 of 0 · pending",
          "unrelated text",
        ].join("\n"),
      ),
    ).toEqual([
      { task: 1, pass: 1, budget: 3, status: "pending" },
      { task: 2, pass: 2, budget: 3, status: "in progress" },
      { task: 3, pass: 3, budget: 3, status: "accepted" },
      { task: 4, pass: 1, budget: 3, status: "exhausted" },
      { task: 5, pass: 1, budget: 3, status: "skipped" },
      { task: 6, pass: 4, budget: 5, status: "pending" },
    ]);
  });

  it("reads an empty progress file as no tasks and resolves relative git-dir under the worktree", async () => {
    const paths: string[] = [];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? {
                ...completedThreadRead,
                thread: {
                  ...completedThreadRead.thread,
                  worktreePath: "/repo/worktree",
                },
                items: [],
              }
            : {},
      })),
      execFile: async (file, args) => {
        expect(file).toBe("git");
        expect(args).toEqual([
          "-C",
          "/repo/worktree",
          "rev-parse",
          "--git-dir",
        ]);
        return ".git/worktrees/feature\n";
      },
      readFile: async (path) => {
        paths.push(path);
        const error = new Error("missing") as NodeJS.ErrnoException;
        error.code = "ENOENT";
        throw error;
      },
    });
    expect(await runtime.readShipProgress(launchReceipt.threadId)).toEqual([]);
    expect(paths).toEqual([
      "/repo/worktree/.git/worktrees/feature/three-pass-progress.md",
    ]);
  });

  it("remints once after 401 and maps the recorded project shape", async () => {
    let minted = 0;
    let rejectFirst = true;
    const calls: string[] = [];
    const methods: string[] = [];
    const responder = fakeMcp(async (name) => ({
      structuredContent: name === "t3_project_list" ? projectPage : {},
    }));
    const fetcher = async (url: string | URL | McpRequest, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as McpRequest;
      calls.push(new Headers(init?.headers).get("authorization") ?? "");
      methods.push(body.method);
      if (body.method === "tools/call" && rejectFirst) {
        rejectFirst = false;
        return new Response("unauthorized", { status: 401 });
      }
      return responder(url, init);
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => `token-${++minted}`,
      fetcher,
    });
    expect(await runtime.listProjects()).toEqual([
      { id: projectPage.projects[0]!.id, name: "petals", path: "/work/petals" },
    ]);
    expect(minted).toBe(2);
    expect(calls).toEqual([
      "Bearer token-1",
      "Bearer token-1",
      "Bearer token-1",
      "Bearer token-2",
      "Bearer token-2",
      "Bearer token-2",
    ]);
    expect(methods).toEqual([
      "initialize",
      "notifications/initialized",
      "tools/call",
      "initialize",
      "notifications/initialized",
      "tools/call",
    ]);
  });

  it("keeps initial CLI mint failures generic", async () => {
    await expect(
      createT3Runtime({
        origin: "http://127.0.0.1:3773",
        mintToken: async () => {
          throw new Error("CLI stdout included private-token-value");
        },
      }),
    ).rejects.toThrow("Could not authenticate with T3 using the CLI");
    await expect(
      createT3Runtime({
        origin: "http://127.0.0.1:3773",
        mintToken: async () => {
          throw new Error("CLI stdout included private-token-value");
        },
      }),
    ).rejects.not.toThrow("private-token-value");
  });

  it("uses OAuth Full access for launches and requires reconnect after OAuth 401", async () => {
    const launchArguments: Record<string, unknown>[] = [];
    const token = "oauth-token-for-test";
    let rejectMcp = false;
    let echoOAuthToken = false;
    let cliMinted = 0;
    const fetcher = async (
      input: string | URL | McpRequest,
      init?: RequestInit,
    ) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/oauth/mcp/register"))
        return Response.json({ client_id: "petals-client" }, { status: 201 });
      if (url.pathname.endsWith("/oauth/mcp/token"))
        return Response.json({
          access_token: token,
          token_type: "Bearer",
          expires_in: 3600,
          scope:
            "orchestration:read orchestration:operate settings:write source-control:write",
        });
      const body = JSON.parse(String(init?.body)) as McpRequest & {
        params?: { name?: string; arguments?: Record<string, unknown> };
      };
      if (rejectMcp && body.method === "tools/call")
        return new Response("unauthorized", { status: 401 });
      return fakeMcp(async (name, args) => {
        if (echoOAuthToken && name === "t3_project_list")
          return {
            isError: true,
            content: [{ type: "text", text: `T3 echoed ${token}` }],
          };
        if (name === "t3_project_list")
          return { structuredContent: projectPage };
        if (name === "orchestrator_capabilities")
          return {
            structuredContent: {
              providers: [
                {
                  providerInstanceId: "codex",
                  models: [{ id: "gpt-6.1-sol" }],
                },
              ],
            },
          };
        if (name === "t3_thread_launch") {
          launchArguments.push(args);
          return { structuredContent: launchReceipt };
        }
        return { structuredContent: {} };
      })(input, init);
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      authMode: "oauth",
      fetcher,
      mintToken: async () => {
        cliMinted++;
        return "legacy-cli-token";
      },
      onAuthorize: async (url) => {
        const callback = new URL(url.searchParams.get("redirect_uri")!);
        callback.searchParams.set("state", url.searchParams.get("state")!);
        callback.searchParams.set("code", "approved-code");
        callback.searchParams.set("iss", url.origin);
        expect((await fetch(callback)).status).toBe(200);
      },
      execFile: async () => "main\n",
    });
    await runtime.launchRun({
      projectId: projectPage.projects[0]!.id,
      branch: "feat/oauth",
      prompt: "Run",
      deliveryKey: "run:study:turn",
      modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
    });
    expect(launchArguments[0]).toMatchObject({ runtimeMode: "full-access" });
    rejectMcp = true;
    await expect(runtime.listProjects()).rejects.toThrow(
      "OAuth session expired; restart Petals and approve access again",
    );
    expect(cliMinted).toBe(0);
    rejectMcp = false;
    echoOAuthToken = true;
    await expect(runtime.listProjects()).rejects.toThrow("[REDACTED]");
    await expect(runtime.listProjects()).rejects.not.toThrow(token);
  });

  it("preserves numeric project cursors and refuses repeated cursors", async () => {
    const cursors: unknown[] = [];
    let pages: Record<string, unknown>[] = [
      { projects: [projectPage.projects[0]], nextCursor: 0 },
      {
        projects: [
          {
            id: "project-2",
            title: "second",
            workspaceRoot: "/work/second",
          },
        ],
        nextCursor: null,
      },
    ];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name !== "t3_project_list") return { structuredContent: {} };
        cursors.push(args.cursor);
        return {
          structuredContent: pages.shift() ?? {
            projects: [],
            nextCursor: null,
          },
        };
      }),
    });
    await expect(runtime.listProjects()).resolves.toEqual([
      { id: projectPage.projects[0]!.id, name: "petals", path: "/work/petals" },
      { id: "project-2", name: "second", path: "/work/second" },
    ]);
    expect(cursors).toEqual([undefined, 0]);

    pages = [
      { projects: [], nextCursor: 23 },
      { projects: [], nextCursor: 23 },
    ];
    await expect(runtime.listProjects()).rejects.toThrow("repeated cursor");
    pages = [{ projects: [] }];
    await expect(runtime.listProjects()).rejects.toThrow(
      "listing is incomplete",
    );
    pages = [{ nextCursor: null }];
    await expect(runtime.listProjects()).rejects.toThrow("project array");
    pages = [
      {
        projects: [{ title: "missing id", workspaceRoot: "/work" }],
        nextCursor: null,
      },
    ];
    await expect(runtime.listProjects()).rejects.toThrow("project id");
  });

  it("launches with the explicit selection even when Codex is first in capabilities", async () => {
    let launchArgs: Record<string, unknown> | undefined;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_project_list")
          return { structuredContent: projectPage };
        if (name === "orchestrator_capabilities")
          return {
            structuredContent: {
              providers: [
                {
                  providerInstanceId: "codex",
                  models: [{ id: "gpt-6.1-sol" }],
                },
              ],
            },
          };
        if (name === "t3_thread_launch") {
          launchArgs = args;
          return { structuredContent: launchReceipt };
        }
        return { structuredContent: {} };
      }),
      execFile: async (file, args) => {
        expect(file).toBe("git");
        expect(args).toEqual([
          "-C",
          "/work/petals",
          "branch",
          "--show-current",
        ]);
        return "main\n";
      },
    });
    await expect(
      runtime.launchRun({
        projectId: projectPage.projects[0]!.id,
        branch: "feat/petals-1",
        prompt: "Implement issue",
        deliveryKey: "run-1:study:turn-1",
        modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
      }),
    ).resolves.toEqual({
      threadId: launchReceipt.threadId,
      receipt: { runId: launchReceipt.runId },
    });
    expect(launchArgs).toMatchObject({
      projectId: projectPage.projects[0]!.id,
      title: "feat/petals-1",
      message: expect.stringContaining(
        "<!-- petals-delivery:run-1%3Astudy%3Aturn-1 -->",
      ),
      modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
      workspaceStrategy: {
        type: "worktree",
        baseRef: "main",
        branch: "feat/petals-1",
        startFromOrigin: false,
      },
    });
  });

  it("forwards attachments on the first thread launch", async () => {
    let launchArgs: Record<string, unknown> | undefined;
    const attachments = [
      {
        type: "image" as const,
        id: "attachment-1",
        name: "screen.png",
        mimeType: "image/png",
        sizeBytes: 3,
      },
    ];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_project_list")
          return { structuredContent: projectPage };
        if (name === "t3_thread_launch") {
          launchArgs = args;
          return { structuredContent: launchReceipt };
        }
        return { structuredContent: {} };
      }),
      execFile: async () => "main\n",
    });

    await runtime.launchRun({
      projectId: projectPage.projects[0]!.id,
      branch: "feat/attachments",
      prompt: "Inspect the image",
      deliveryKey: "run-attachments:study:turn",
      modelSelection: { instanceId: "claude", model: "claude-opus-5-5" },
      attachments,
    });
    expect(launchArgs).toMatchObject({ attachments });
  });

  it("lists only enabled providers that have selectable models", async () => {
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) =>
        name === "orchestrator_capabilities"
          ? {
              structuredContent: {
                providers: [
                  {
                    providerInstanceId: "disabled",
                    displayName: "Disabled Claude",
                    driverKind: "claude",
                    constraints: ["Provider instance is disabled."],
                    models: [{ id: "claude-opus-5-5" }],
                  },
                  {
                    providerInstanceId: "empty",
                    displayName: "Empty",
                    driverKind: "codex",
                    constraints: [],
                    models: [],
                  },
                  {
                    providerInstanceId: "codex-main",
                    displayName: "Codex Main",
                    driverKind: "codex",
                    constraints: [],
                    models: [{ id: "gpt-6.1-sol", label: "GPT 6.1 Sol" }],
                  },
                ],
              },
            }
          : { structuredContent: {} },
      ),
    });

    await expect(runtime.listModels()).resolves.toEqual([
      {
        instanceId: "codex-main",
        name: "Codex Main",
        kind: "codex",
        models: [{ id: "gpt-6.1-sol", label: "GPT 6.1 Sol" }],
      },
    ]);
  });

  it("prepares and uploads exact attachment bytes without forwarding MCP auth", async () => {
    const bytes = new Uint8Array([0, 1, 2, 255]);
    let prepareArgs: Record<string, unknown> | undefined;
    let uploadRequest: { url: string; init: RequestInit } | undefined;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "secret-mcp-token",
      fetcher: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === "/mcp") {
          const mcpFetch = fakeMcp(async (name, args) => {
            if (name === "t3_attachment_prepare_upload") {
              prepareArgs = args;
              return {
                structuredContent: {
                  attachmentId: "attachment-1",
                  relativeUrl: "/api/attachments/upload/signed-token",
                },
              };
            }
            return { structuredContent: {} };
          });
          return mcpFetch(input, init);
        }
        uploadRequest = { url: String(input), init: init ?? {} };
        return new Response(null, { status: 204 });
      },
    });

    await expect(
      runtime.uploadAttachment({
        name: "screen.png",
        mimeType: "image/png",
        bytes,
      }),
    ).resolves.toEqual({
      type: "image",
      id: "attachment-1",
      name: "screen.png",
      mimeType: "image/png",
      sizeBytes: 4,
    });
    expect(prepareArgs).toEqual({
      upload: {
        type: "image",
        name: "screen.png",
        mimeType: "image/png",
        sizeBytes: 4,
      },
    });
    expect(uploadRequest?.url).toBe(
      "http://127.0.0.1:3773/api/attachments/upload/signed-token",
    );
    expect(uploadRequest?.init.method).toBe("POST");
    expect(new Headers(uploadRequest?.init.headers).get("content-type")).toBe(
      "image/png",
    );
    expect(new Headers(uploadRequest?.init.headers).has("authorization")).toBe(
      false,
    );
    expect(uploadRequest?.init.redirect).toBe("error");
    expect(
      new Uint8Array(
        await new Response(uploadRequest?.init.body).arrayBuffer(),
      ),
    ).toEqual(bytes);
  });

  it.each([
    { name: "large.png", mimeType: "image/png", size: 10 * 1024 * 1024 + 1 },
    {
      name: "large.pdf",
      mimeType: "application/pdf",
      size: 50 * 1024 * 1024 + 1,
    },
  ])("tags oversized $name as a client error", async ({ name, mimeType, size }) => {
    let mcpCalls = 0;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async () => {
        mcpCalls++;
        return { structuredContent: {} };
      }),
    });

    await expect(
      runtime.uploadAttachment({ name, mimeType, bytes: new Uint8Array(size) }),
    ).rejects.toBeInstanceOf(T3ClientError);
    expect(mcpCalls).toBe(0);
  });

  it("redacts a token echoed by a failed T3 tool", async () => {
    const token = "private-session-token";
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => token,
      fetcher: fakeMcp(async () => ({
        isError: true,
        content: [{ type: "text", text: `request rejected with ${token}` }],
      })),
    });
    await expect(runtime.listProjects()).rejects.toThrow("[REDACTED]");
    await expect(runtime.listProjects()).rejects.not.toThrow(token);
  });

  it("rejects non-loopback origins before minting or sending a token", async () => {
    let minted = 0;
    let requested = false;
    for (const origin of [
      "http://example.com",
      "http://127.0.0.1.evil.example",
      "https://127.0.0.1/mcp",
      "file://127.0.0.1",
      "http://user@127.0.0.1",
    ]) {
      await expect(
        createT3Runtime({
          origin,
          mintToken: async () => {
            minted++;
            return "never-minted";
          },
          fetcher: async () => {
            requested = true;
            return Response.json({});
          },
        }),
      ).rejects.toThrow("loopback HTTP(S)");
    }
    await expect(
      createT3Runtime({
        homeDir: "/test-home",
        readFile: async () =>
          JSON.stringify({ origin: "https://evil.example" }),
        mintToken: async () => {
          minted++;
          return "never-minted";
        },
        fetcher: async () => {
          requested = true;
          return Response.json({});
        },
      }),
    ).rejects.toThrow("loopback HTTP(S)");
    expect(minted).toBe(0);
    expect(requested).toBe(false);
  });

  it("redacts tokens minted before and after a 401", async () => {
    let minted = 0;
    let rejectedFirst = false;
    const responder = fakeMcp(async () => ({
      isError: true,
      content: [{ type: "text", text: "old-token-1 was rejected" }],
    }));
    const fetcher = async (url: string | URL | McpRequest, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as McpRequest;
      if (body.method === "tools/call" && !rejectedFirst) {
        rejectedFirst = true;
        return new Response("unauthorized", { status: 401 });
      }
      return responder(url, init);
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => `old-token-${++minted}`,
      fetcher,
    });
    await expect(runtime.listProjects()).rejects.toThrow("[REDACTED]");
    await expect(runtime.listProjects()).rejects.not.toThrow("old-token-1");
  });

  it("expands a configured picker path without using a shell", async () => {
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      homeDir: "/test-home",
      mintToken: async () => "memory-token",
      execFile: async (file, args) => {
        expect(file).toBe(
          "/test-home/.claude_work/skills/ship-plan/pick-account.sh",
        );
        expect(args).toEqual(["claude"]);
        return "claude-code\n";
      },
      fetcher: fakeMcp(async () => ({ structuredContent: {} })),
    });
    await expect(
      runtime.pickInstance(
        "claude",
        "~/.claude_work/skills/ship-plan/pick-account.sh",
      ),
    ).resolves.toBe("claude-code");
  });

  it("loops through wait timeouts and reads the assistant reply for the exact run", async () => {
    let waits = 0;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => {
        if (name === "t3_thread_wait")
          return {
            structuredContent: {
              threadId: launchReceipt.threadId,
              runId: launchReceipt.runId,
              status: waits++ === 0 ? "running" : "completed",
              timedOut: waits === 1,
            },
          };
        if (name === "t3_thread_read")
          return { structuredContent: completedThreadRead };
        return { structuredContent: {} };
      }),
      waitTimeoutMs: 1,
    });
    await expect(
      runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
    ).resolves.toEqual({
      runId: launchReceipt.runId,
      replyText: '```petals {"status":"done","summary":"ok"} ```',
    });
    expect(waits).toBe(2);
  });

  it.each(["idle", "cancelled", "rolled_back"])(
    "does not treat exact run status %s as a completed reply",
    async (status) => {
      const runtime = await createT3Runtime({
        origin: "http://127.0.0.1:3773",
        mintToken: async () => "memory-token",
        fetcher: fakeMcp(async (name) => ({
          structuredContent:
            name === "t3_thread_wait"
              ? {
                  threadId: launchReceipt.threadId,
                  runId: launchReceipt.runId,
                  status,
                  timedOut: true,
                }
              : completedThreadRead,
        })),
      });
      await expect(
        runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
      ).resolves.toMatchObject({
        runId: launchReceipt.runId,
        failed: `T3 run ended with status ${status}.`,
      });
    },
  );

  it("returns a pending access state instead of hiding a T3 permission request", async () => {
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_wait"
            ? {
                threadId: launchReceipt.threadId,
                runId: launchReceipt.runId,
                status: "running",
                timedOut: true,
              }
            : {
                ...completedThreadRead,
                thread: {
                  ...completedThreadRead.thread,
                  pendingRequestCount: 1,
                },
              },
      })),
    });
    await expect(
      runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
    ).resolves.toEqual({
      runId: launchReceipt.runId,
      replyText: "",
      pendingRequest: true,
    });
  });

  it("waits without a stale run id and returns the current active parent identity", async () => {
    let waitArgs: Record<string, unknown> | undefined;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_wait") {
          waitArgs = args;
          return {
            structuredContent: {
              threadId: launchReceipt.threadId,
              runId: launchReceipt.runId,
              status: "completed",
              timedOut: false,
            },
          };
        }
        if (name === "t3_thread_read")
          return {
            structuredContent: {
              ...completedThreadRead,
              thread: {
                ...completedThreadRead.thread,
                status: "running",
                activeRunId: "run:parent:new-wakeup",
              },
              items: [],
            },
          };
        return { structuredContent: {} };
      }),
    });
    await expect(
      runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
    ).resolves.toEqual({
      status: "active",
      runId: "run:parent:new-wakeup",
    });
    expect(waitArgs).toEqual({
      threadId: launchReceipt.threadId,
      timeoutMs: 250,
    });
  });

  it.each(["preparing", "queued", "starting", "running", "waiting"])(
    "treats the current %s parent run as active",
    async (status) => {
      const runtime = await createT3Runtime({
        origin: "http://127.0.0.1:3773",
        mintToken: async () => "memory-token",
        fetcher: fakeMcp(async (name) => ({
          structuredContent:
            name === "t3_thread_wait"
              ? {
                  threadId: launchReceipt.threadId,
                  runId: launchReceipt.runId,
                  status,
                  timedOut: false,
                }
              : {
                  ...completedThreadRead,
                  thread: {
                    ...completedThreadRead.thread,
                    status,
                    activeRunId: `run:parent:${status}`,
                  },
                  items: [],
                },
        })),
      });
      await expect(
        runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
      ).resolves.toEqual({
        status: "active",
        runId: `run:parent:${status}`,
      });
    },
  );

  it("reports idle only from a terminal snapshot and fails without current-run proof", async () => {
    let thread = completedThreadRead.thread;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_wait"
            ? {
                threadId: launchReceipt.threadId,
                runId: null,
                status: "idle",
                timedOut: false,
              }
            : { ...completedThreadRead, thread, items: [] },
      })),
    });
    await expect(
      runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
    ).resolves.toEqual({
      status: "idle",
    });
    thread = {
      ...completedThreadRead.thread,
      status: "idle",
      activeRunId: null,
    };
    await expect(
      runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
    ).resolves.toEqual({ status: "idle" });
    thread = {
      ...completedThreadRead.thread,
      status: "running",
      activeRunId: null,
    };
    await expect(
      runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
    ).rejects.toThrow("without its current run identity");
    thread = {
      ...completedThreadRead.thread,
      status: "unknown",
      activeRunId: null,
    };
    await expect(
      runtime.waitUntilThreadIdle!(launchReceipt.threadId, 250),
    ).rejects.toThrow("unknown thread status");
  });

  it("uses delivery markers for sends and reconciles only complete history", async () => {
    let history = completedThreadRead;
    let sent: Record<string, unknown> | undefined;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_send") {
          sent = args;
          return { structuredContent: sendReceipt };
        }
        if (name === "t3_thread_read") return { structuredContent: history };
        return { structuredContent: {} };
      }),
    });
    const receipt = await runtime.send(
      launchReceipt.threadId,
      "Continue",
      "run-1:study:turn-1",
    );
    expect(receipt).toEqual({
      runId: sendReceipt.runId,
      messageId: sendReceipt.messageId,
    });
    expect(sent?.message).toContain(
      "<!-- petals-delivery:run-1%3Astudy%3Aturn-1 -->",
    );

    const notFound = await runtime.reconcileSend(
      launchReceipt.threadId,
      "run-1:ship:prompt",
    );
    expect(notFound).toEqual({ status: "not_found" });

    history = {
      ...completedThreadRead,
      items: [
        ...completedThreadRead.items,
        {
          position: 6,
          runId: sendReceipt.runId,
          messageId: "message:marked",
          itemId: "turn-item:message:marked",
          type: "user_message",
          text: "retry <!-- petals-delivery:run-1%3Aship%3Aprompt -->",
          textTruncated: false,
          nextTextOffset: null,
        },
      ],
      nextPosition: 6,
    };
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:ship:prompt"),
    ).resolves.toEqual({
      status: "found",
      receipt: { runId: sendReceipt.runId, messageId: "message:marked" },
    });
  });

  it("allows nullable message IDs on unrelated rows and requires IDs for marker receipts", async () => {
    let history: TestHistory = {
      ...completedThreadRead,
      items: [
        completedThreadRead.items[0]!,
        {
          ...completedThreadRead.items[0]!,
          position: 1,
          runId: null,
          messageId: null,
          itemId: "unrelated-user-without-receipt",
          text: "unrelated text",
        },
        completedThreadRead.items[1]!,
        {
          ...completedThreadRead.items[1]!,
          position: 3,
          runId: null,
          messageId: null,
          itemId: "unrelated-assistant-without-receipt",
          text: null,
        },
        completedThreadRead.items[2]!,
        completedThreadRead.items[3]!,
        {
          ...completedThreadRead.items[0]!,
          position: 6,
          runId: sendReceipt.runId,
          messageId: sendReceipt.messageId,
          itemId: "marked-user",
          text: "retry <!-- petals-delivery:run-1%3Aship%3Aprompt -->",
        },
      ],
      nextPosition: 6,
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? history
            : name === "t3_thread_list"
              ? {
                  threads: [
                    {
                      threadId: launchReceipt.threadId,
                      title: "feat/petals-1",
                      parentThreadId: null,
                      status: "completed",
                    },
                  ],
                  nextCursor: null,
                }
              : name === "t3_thread_wait"
                ? {
                    threadId: launchReceipt.threadId,
                    runId: launchReceipt.runId,
                    status: "completed",
                    timedOut: false,
                  }
                : {},
      })),
    });

    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:ship:prompt"),
    ).resolves.toEqual({
      status: "found",
      receipt: { runId: sendReceipt.runId, messageId: sendReceipt.messageId },
    });
    await expect(
      runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
    ).resolves.toMatchObject({
      replyText: '```petals {"status":"done","summary":"ok"} ```',
    });
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "feat/petals-1"),
    ).resolves.toEqual({
      status: "found",
      threadId: launchReceipt.threadId,
      receipt: { runId: launchReceipt.runId, messageId: "mcp:launch-message" },
    });

    history = {
      ...history,
      items: history.items.map((item) =>
        item.itemId === "unrelated-user-without-receipt"
          ? { ...item, text: null }
          : item,
      ),
    };
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:ship:prompt"),
    ).resolves.toMatchObject({ status: "ambiguous" });

    history = {
      ...history,
      items: history.items.map((item) =>
        item.itemId === "unrelated-user-without-receipt"
          ? { ...item, text: "unrelated text" }
          : item.itemId === "marked-user"
            ? { ...item, runId: null, messageId: null }
            : item,
      ),
    };
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:ship:prompt"),
    ).resolves.toMatchObject({ status: "ambiguous" });
  });

  it("does not report not_found when a user message has unreadable text", async () => {
    const history: TestHistory = {
      ...completedThreadRead,
      items: completedThreadRead.items.map((item, index) =>
        index === 0 ? { ...item, text: null, textTruncated: false } : item,
      ),
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent: name === "t3_thread_read" ? history : {},
      })),
    });

    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "missing-delivery-key"),
    ).resolves.toMatchObject({ status: "ambiguous" });
  });

  it("keeps marker search ambiguous when truncated user text cannot be continued", async () => {
    const history: TestHistory = {
      ...completedThreadRead,
      items: completedThreadRead.items.map((item, index) =>
        index === 0
          ? {
              ...item,
              text: null,
              textTruncated: true,
              nextTextOffset: 100,
            }
          : item,
      ),
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_read" && args.itemId)
          return {
            isError: true,
            content: [{ type: "text", text: "continuation unavailable" }],
          };
        return {
          structuredContent: name === "t3_thread_read" ? history : {},
        };
      }),
    });

    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "missing-delivery-key"),
    ).resolves.toMatchObject({ status: "ambiguous" });
  });

  it("does not substitute a later message when the branch launch receipt has null IDs", async () => {
    const history = {
      ...completedThreadRead,
      items: [
        {
          ...completedThreadRead.items[0]!,
          runId: null,
          messageId: null,
        },
        ...completedThreadRead.items.slice(1),
      ],
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? history
            : name === "t3_thread_list"
              ? {
                  threads: [
                    {
                      threadId: launchReceipt.threadId,
                      title: "feat/petals-1",
                      parentThreadId: null,
                      status: "completed",
                    },
                  ],
                  nextCursor: null,
                }
              : {},
      })),
    });
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "feat/petals-1"),
    ).resolves.toMatchObject({ status: "ambiguous" });
  });

  it("requires readable branch launch text and recovers a truncated launch", async () => {
    let history: TestHistory = {
      ...completedThreadRead,
      items: completedThreadRead.items.map((item, index) =>
        index === 0 ? { ...item, text: null, textTruncated: false } : item,
      ),
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => ({
        structuredContent:
          name === "t3_thread_read"
            ? args.itemId
              ? {
                  ...history,
                  items: [
                    {
                      ...history.items[0]!,
                      text: "readable launch prompt",
                      textTruncated: false,
                      nextTextOffset: null,
                    },
                  ],
                }
              : history
            : name === "t3_thread_list"
              ? {
                  threads: [
                    {
                      threadId: launchReceipt.threadId,
                      title: "feat/petals-1",
                      parentThreadId: null,
                      status: "completed",
                    },
                  ],
                  nextCursor: null,
                }
              : {},
      })),
    });

    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "feat/petals-1"),
    ).resolves.toMatchObject({ status: "ambiguous" });

    history = {
      ...history,
      items: history.items.map((item, index) =>
        index === 0
          ? { ...item, textTruncated: true, nextTextOffset: 50 }
          : item,
      ),
    };
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "feat/petals-1"),
    ).resolves.toEqual({
      status: "found",
      threadId: launchReceipt.threadId,
      receipt: { runId: launchReceipt.runId, messageId: "mcp:launch-message" },
    });
  });

  it("treats incomplete history as ambiguous and never calls it not_found", async () => {
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? { ...completedThreadRead, hasMore: true, nextPosition: null }
            : {},
      })),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:ship:prompt"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 message history is incomplete.",
    });
  });

  it("treats missing or malformed item arrays as incomplete history", async () => {
    let page: Record<string, unknown> = {
      thread: completedThreadRead.thread,
      hasMore: false,
      nextPosition: 5,
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? page
            : name === "t3_thread_wait"
              ? {
                  threadId: launchReceipt.threadId,
                  runId: launchReceipt.runId,
                  status: "completed",
                  timedOut: false,
                }
              : {},
      })),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toMatchObject({
      status: "ambiguous",
    });
    page = {
      ...completedThreadRead,
      items: [{ position: 0, type: "user_message", text: "unsearchable" }],
    };
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toMatchObject({
      status: "ambiguous",
    });
  });

  it("requires explicit history terminal metadata and rejects contradictory continuation", async () => {
    let page: Record<string, unknown> = {
      ...completedThreadRead,
      hasMore: undefined,
      nextPosition: 5,
    };
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name) => ({
        structuredContent:
          name === "t3_thread_read"
            ? page
            : name === "t3_thread_wait"
              ? {
                  threadId: launchReceipt.threadId,
                  runId: launchReceipt.runId,
                  status: "completed",
                  timedOut: false,
                }
              : {},
      })),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 message history is incomplete.",
    });
    await expect(
      runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
    ).resolves.toMatchObject({
      failed: "T3 thread history is incomplete.",
    });

    page = { ...completedThreadRead, hasMore: true, nextPosition: null };
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 message history is incomplete.",
    });
  });

  it("guards repeated history cursors for reconciliation and wait", async () => {
    let reads = 0;
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_wait")
          return {
            structuredContent: {
              threadId: launchReceipt.threadId,
              runId: launchReceipt.runId,
              status: "completed",
              timedOut: false,
            },
          };
        if (name === "t3_thread_read") {
          reads++;
          return {
            structuredContent: {
              thread: completedThreadRead.thread,
              items: [
                {
                  ...completedThreadRead.items[0],
                  position: args.afterPosition === undefined ? 0 : 10,
                  itemId: "unmarked-user",
                  messageId: "message:unmarked",
                  text: "unmarked",
                },
              ],
              hasMore: true,
              nextPosition: 9,
            },
          };
        }
        return { structuredContent: {} };
      }),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 message history is incomplete.",
    });
    await expect(
      runtime.waitForTurn(launchReceipt.threadId, launchReceipt.runId),
    ).resolves.toEqual({
      runId: launchReceipt.runId,
      replyText: "",
      failed: "T3 thread history is incomplete.",
    });
    expect(reads).toBe(4);
  });

  it("walks every message page before resolving a marker", async () => {
    const cursors: unknown[] = [];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name !== "t3_thread_read") return { structuredContent: {} };
        cursors.push(args.afterPosition);
        return {
          structuredContent:
            args.afterPosition === undefined
              ? {
                  thread: completedThreadRead.thread,
                  items: [completedThreadRead.items[0]],
                  hasMore: true,
                  nextPosition: 0,
                }
              : {
                  thread: completedThreadRead.thread,
                  items: [
                    {
                      position: 2,
                      runId: launchReceipt.runId,
                      messageId: "message:marked",
                      itemId: "marked-user",
                      type: "user_message",
                      text: "retry <!-- petals-delivery:run-1%3Astudy%3Aturn-1 -->",
                      textTruncated: false,
                      nextTextOffset: null,
                    },
                  ],
                  hasMore: false,
                  nextPosition: 2,
                },
        };
      }),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toEqual({
      status: "found",
      receipt: { runId: launchReceipt.runId, messageId: "message:marked" },
    });
    expect(cursors).toEqual([undefined, 0]);
  });

  it("finds a branch receipt exhaustively and treats an incomplete listing as ambiguous", async () => {
    const cursors: unknown[] = [];
    let pages: Record<string, unknown>[] = [
      { projectId: projectPage.projects[0]!.id, threads: [], nextCursor: 11 },
      {
        projectId: projectPage.projects[0]!.id,
        threads: [
          {
            threadId: launchReceipt.threadId,
            title: "feat/petals-1",
            parentThreadId: null,
            status: "completed",
          },
        ],
        nextCursor: null,
      },
    ];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_list") {
          cursors.push(args.cursor);
          return {
            structuredContent: pages.shift() ?? {
              threads: [],
              nextCursor: null,
            },
          };
        }
        return {
          structuredContent:
            name === "t3_thread_read" ? completedThreadRead : {},
        };
      }),
    });
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "feat/petals-1"),
    ).resolves.toEqual({
      status: "found",
      threadId: launchReceipt.threadId,
      receipt: { runId: launchReceipt.runId, messageId: "mcp:launch-message" },
    });
    expect(cursors).toEqual([undefined, 11]);
    pages = [
      {
        projectId: projectPage.projects[0]!.id,
        threads: [],
        hasMore: true,
        nextCursor: null,
      },
    ];
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 thread listing is incomplete.",
    });
    pages = [
      { projectId: projectPage.projects[0]!.id, threads: [], nextCursor: 4 },
    ];
    pages.push({
      projectId: projectPage.projects[0]!.id,
      threads: [],
      nextCursor: 4,
    });
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 thread listing repeated a cursor.",
    });
    pages = [
      { projectId: projectPage.projects[0]!.id, threads: [], nextCursor: null },
    ];
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "not_found",
    });
    pages = [{ nextCursor: null }];
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 thread listing is malformed.",
    });
    pages = [{ threads: [{ threadId: "malformed" }], nextCursor: null }];
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 thread listing is malformed.",
    });
    pages = [{ projectId: projectPage.projects[0]!.id, threads: [] }];
    await expect(
      runtime.findThreadByBranch(projectPage.projects[0]!.id, "missing"),
    ).resolves.toEqual({
      status: "ambiguous",
      reason: "T3 thread listing is incomplete.",
    });
  });

  it("counts active descendants through inactive parents and paginated child rows", async () => {
    const cursors: unknown[] = [];
    let pages: Record<string, unknown>[] = [
      {
        threads: [
          {
            threadId: "child-inactive",
            title: "child inactive",
            parentThreadId: launchReceipt.threadId,
            status: "completed",
          },
          {
            threadId: "child-starting",
            title: "child starting",
            parentThreadId: launchReceipt.threadId,
            status: "starting",
          },
          {
            threadId: "child-queued",
            title: "child queued",
            parentThreadId: launchReceipt.threadId,
            status: "queued",
          },
          {
            threadId: "child-idle",
            title: "child idle",
            parentThreadId: launchReceipt.threadId,
            status: "idle",
          },
          {
            threadId: "child-cancelled",
            title: "child cancelled",
            parentThreadId: launchReceipt.threadId,
            status: "cancelled",
          },
          {
            threadId: "child-rolled-back",
            title: "child rolled back",
            parentThreadId: launchReceipt.threadId,
            status: "rolled_back",
          },
        ],
        nextCursor: 5,
      },
      {
        threads: [
          {
            threadId: "grandchild-waiting",
            title: "grandchild waiting",
            parentThreadId: "child-inactive",
            status: "waiting",
          },
          {
            threadId: "grandchild-preparing",
            title: "grandchild preparing",
            parentThreadId: "child-inactive",
            status: "preparing",
          },
          {
            threadId: "inactive-leaf",
            title: "inactive leaf",
            parentThreadId: "child-inactive",
            status: "completed",
          },
          {
            threadId: "cancelled-grandchild-running",
            title: "cancelled grandchild running",
            parentThreadId: "child-cancelled",
            status: "running",
          },
          {
            threadId: "rolled-back-grandchild-waiting",
            title: "rolled-back grandchild waiting",
            parentThreadId: "child-rolled-back",
            status: "waiting",
          },
        ],
        nextCursor: 8,
      },
      {
        threads: [
          {
            threadId: "great-grandchild-running",
            title: "great-grandchild running",
            parentThreadId: "inactive-leaf",
            status: "running",
          },
          {
            threadId: launchReceipt.threadId,
            title: "cycle",
            parentThreadId: "child-inactive",
            status: "running",
          },
        ],
        nextCursor: null,
      },
    ];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        if (name === "t3_thread_read")
          return {
            structuredContent: {
              ...completedThreadRead,
              thread: { ...completedThreadRead.thread, projectId: "project-1" },
              items: [],
            },
          };
        if (name === "t3_thread_list") {
          cursors.push(args.cursor);
          return { structuredContent: pages.shift() };
        }
        return { structuredContent: {} };
      }),
    });
    await expect(runtime.activeChildren(launchReceipt.threadId)).resolves.toBe(
      7,
    );
    expect(cursors).toEqual([undefined, 5, 8]);
    pages = [{ threads: [] }];
    await expect(
      runtime.activeChildren(launchReceipt.threadId),
    ).rejects.toThrow("child listing is incomplete");
    pages = [{ nextCursor: null }];
    await expect(
      runtime.activeChildren(launchReceipt.threadId),
    ).rejects.toThrow("child listing is malformed");
    pages = [{ threads: [{ threadId: "malformed" }], nextCursor: null }];
    await expect(
      runtime.activeChildren(launchReceipt.threadId),
    ).rejects.toThrow("child listing is malformed");
  });

  it("continues truncated message text before reconciling a marker", async () => {
    const requests: Record<string, unknown>[] = [];
    const runtime = await createT3Runtime({
      origin: "http://127.0.0.1:3773",
      mintToken: async () => "memory-token",
      fetcher: fakeMcp(async (name, args) => {
        requests.push(args);
        if (name !== "t3_thread_read") return { structuredContent: {} };
        if (args.itemId === "truncated-user")
          return {
            structuredContent: {
              ...completedThreadRead,
              items: [
                {
                  ...completedThreadRead.items[0],
                  itemId: "truncated-user",
                  text: " prompt <!-- petals-delivery:run-1%3Astudy%3Aturn-1 -->",
                  textTruncated: false,
                  nextTextOffset: null,
                },
              ],
            },
          };
        return {
          structuredContent: {
            ...completedThreadRead,
            items: [
              {
                ...completedThreadRead.items[0],
                itemId: "truncated-user",
                messageId: "message:marked",
                text: null,
                textTruncated: true,
                nextTextOffset: 100,
              },
            ],
            hasMore: false,
          },
        };
      }),
    });
    await expect(
      runtime.reconcileSend(launchReceipt.threadId, "run-1:study:turn-1"),
    ).resolves.toEqual({
      status: "found",
      receipt: { runId: launchReceipt.runId, messageId: "message:marked" },
    });
    expect(
      requests.some(
        (args) => args.itemId === "truncated-user" && args.textOffset === 100,
      ),
    ).toBe(true);
  });

  it.skipIf(!process.env.PETALS_LIVE_T3)(
    "launches, waits for, reads, reconciles, interrupts, and archives a no-edit T3 run",
    async () => {
      const runtime = await createT3Runtime();
      const project = (await runtime.listProjects()).find((item) => item.path);
      if (!project)
        throw new Error("T3 has no registered project with a workspace path.");
      const branch = `feat/petals-live-${Date.now()}`;
      const deliveryKey = `live-smoke:${branch}`;
      let threadId: string | undefined;
      try {
        const launched = await runtime.launchRun({
          projectId: project.id,
          branch,
          prompt:
            'Reply with exactly: ```petals {"status":"done","summary":"ok"} ```',
          deliveryKey,
          modelSelection: {
            instanceId: "claude",
            model: "claude-opus-5-5",
          },
        });
        threadId = launched.threadId;
        const result = await runtime.waitForTurn(
          threadId,
          launched.receipt.runId,
        );
        expect(result.runId).toBe(launched.receipt.runId);
        expect(parsePetalsBlock(result.replyText)).toEqual({
          status: "done",
          summary: "ok",
        });
        const reconciled = await runtime.reconcileSend(threadId, deliveryKey);
        expect(reconciled.status).toBe("found");
        if (reconciled.status === "found") {
          expect(reconciled.receipt.runId).toBe(launched.receipt.runId);
          expect(reconciled.receipt.messageId).toBeTruthy();
        }
        expect(await runtime.readShipProgress(threadId)).toEqual([]);
      } finally {
        if (threadId) {
          try {
            await runtime.interrupt(threadId);
          } finally {
            await runtime.archiveThread(threadId);
          }
        }
      }
    },
    180_000,
  );
});
