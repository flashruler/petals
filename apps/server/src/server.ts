import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server as HttpServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { createEngine, type AgentRuntime } from "@petals/engine";
import { flowPipeline } from "@petals/engine/pipelines/flow";
import type { Attachment, ModelsResponse, Project } from "@petals/contracts";
import { createApp } from "./app.js";
import { createManualIssueSource } from "./issue-source.js";
import { defaultDatabasePath, openStore } from "./db/store.js";
import { createFakeRuntime } from "./runtime/fake.js";
import { createT3Runtime } from "./t3/index.js";
import type { FakeRuntimeOptions } from "./runtime/fake.js";

type RuntimeWithProjects = AgentRuntime & {
  listProjects(): Promise<Project[]>;
  listModels(): Promise<ModelsResponse["providers"]>;
  uploadAttachment(input: {
    name: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<Attachment>;
};

export type ServerOptions = {
  dbPath?: string;
  runtimeMode?: "t3" | "fake";
  t3AuthMode?: "oauth" | "cli";
  fakeBadTurn?: boolean;
  fakeBeforeWait?: FakeRuntimeOptions["beforeWait"];
  fakeBeforeListProjects?: FakeRuntimeOptions["beforeListProjects"];
  fakeOnLaunch?: FakeRuntimeOptions["onLaunch"];
  runtime?: RuntimeWithProjects;
};

export async function createServer(options: ServerOptions = {}) {
  const dbPath = options.dbPath ?? defaultDatabasePath();
  const store = openStore(dbPath);
  let engine: ReturnType<typeof createEngine> | undefined;
  let runtime: RuntimeWithProjects | undefined;
  try {
    const runtimeMode =
      options.runtimeMode ?? process.env.PETALS_RUNTIME ?? "t3";
    if (runtimeMode !== "t3" && runtimeMode !== "fake")
      throw new Error("PETALS_RUNTIME must be 't3' or 'fake'.");
    let t3AuthMode: "oauth" | "cli" = "oauth";
    if (runtimeMode === "t3") {
      const requestedAuthMode =
        options.t3AuthMode ?? process.env.PETALS_T3_AUTH ?? "oauth";
      if (requestedAuthMode !== "oauth" && requestedAuthMode !== "cli")
        throw new Error("PETALS_T3_AUTH must be 'oauth' or 'cli'.");
      t3AuthMode = requestedAuthMode;
    }
    runtime =
      options.runtime ??
      (runtimeMode === "fake"
        ? createFakeRuntime(store.db, {
            badTurn:
              options.fakeBadTurn ?? process.env.PETALS_FAKE_BAD_TURN === "1",
            beforeWait:
              options.fakeBeforeWait ??
              (process.env.PETALS_FAKE_PAUSE_AFTER_RECEIPT === "1"
                ? (deliveryKey) =>
                    deliveryKey.includes(":spec:")
                      ? new Promise<void>(() => {
                          setInterval(() => {}, 1_000);
                        })
                      : undefined
                : undefined),
            beforeListProjects: options.fakeBeforeListProjects,
            onLaunch: options.fakeOnLaunch,
          })
        : await createT3Runtime({
            authMode: t3AuthMode,
            oauthCachePath:
              dbPath === ":memory:"
                ? undefined
                : join(dirname(resolve(dbPath)), "t3-oauth.json"),
          }));
    const activeEngine = createEngine({
      runtime,
      store,
      clock: { now: () => new Date().toISOString(), id: randomUUID },
      pipelines: [flowPipeline],
    });
    engine = activeEngine;
    await activeEngine.resumeAll();
    const { app, closeStreams, stopAcceptingRequests, waitForRequests } =
      createApp({
        store,
        engine: activeEngine,
        runtime,
        issueSource: createManualIssueSource(),
      });
    let closePromise: Promise<void> | undefined;
    const close = () => {
      closeStreams();
      stopAcceptingRequests();
      closePromise ??= (async () => {
        try {
          await activeEngine.shutdown();
          await waitForRequests();
        } finally {
          store.close();
        }
      })();
      return closePromise;
    };
    return {
      app,
      engine: activeEngine,
      runtime,
      store,
      closeStreams,
      stopAcceptingRequests,
      close,
    };
  } catch (error) {
    try {
      if (engine) await engine.shutdown();
      else await runtime?.dispose?.();
    } finally {
      store.close();
    }
    throw error;
  }
}

export async function startServer(
  options: ServerOptions & { port?: number } = {},
) {
  const context = await createServer(options);
  let server: ReturnType<typeof serve> | undefined;
  try {
    server = serve({
      fetch: context.app.fetch,
      hostname: "127.0.0.1",
      port: options.port ?? Number(process.env.PORT ?? 4000),
    });
    await once(server, "listening");
  } catch (error) {
    try {
      server?.close();
    } catch {
      // Listener never bound; context cleanup above is sufficient.
    }
    await context.close();
    throw error;
  }
  if (!server) throw new Error("HTTP server failed to start.");
  const httpServer = server as unknown as HttpServer;
  let closePromise: Promise<void> | undefined;
  return {
    ...context,
    httpServer: server,
    close: () => {
      if (closePromise) return closePromise;
      closePromise ??= (async () => {
        context.closeStreams();
        context.stopAcceptingRequests();
        try {
          await new Promise<void>((resolve, reject) => {
            httpServer.close((error) => (error ? reject(error) : resolve()));
            httpServer.closeAllConnections();
          });
        } finally {
          await context.close();
        }
      })();
      return closePromise;
    },
  };
}
