import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { authenticateT3OAuth, forgetT3OAuthToken } from "./oauth.js";

const origin = "http://127.0.0.1:3773";
const fullScope =
  "orchestration:read orchestration:operate settings:write source-control:write";

function responseForToken(scope = fullScope) {
  return Response.json({
    access_token: "oauth-session-secret",
    token_type: "Bearer",
    expires_in: 60,
    scope,
  });
}

function callbackFrom(url: URL, params: Record<string, string>) {
  const callback = new URL(url.searchParams.get("redirect_uri")!);
  callback.searchParams.set("iss", url.origin);
  for (const [key, value] of Object.entries(params))
    callback.searchParams.set(key, value);
  return fetch(callback);
}

describe("T3 OAuth bootstrap", () => {
  it("reuses the cached token, then the cached client after the token is rejected", async () => {
    const cachePath = join(
      await mkdtemp(join(tmpdir(), "petals-oauth-")),
      "t3-oauth.json",
    );
    const paths: string[] = [];
    const clientIds: string[] = [];
    const options = {
      cachePath,
      fetcher: async (input: RequestInfo | URL) => {
        const url = String(input);
        paths.push(new URL(url).pathname);
        if (url.endsWith("/oauth/mcp/register"))
          return Response.json({ client_id: "kept-client" }, { status: 201 });
        return responseForToken();
      },
      onAuthorize: async (url: URL) => {
        clientIds.push(url.searchParams.get("client_id")!);
        await callbackFrom(url, {
          state: url.searchParams.get("state")!,
          code: "code",
        });
      },
    };
    // expires_in 60s is inside the 60s refresh margin, so give the fixture a longer life.
    const longLived = async (input: RequestInfo | URL) => {
      const response = await options.fetcher(input);
      if (!String(input).endsWith("/oauth/mcp/token")) return response;
      return Response.json({ ...(await response.json()), expires_in: 3600 });
    };

    expect(
      await authenticateT3OAuth(origin, { ...options, fetcher: longLived }),
    ).toBe("oauth-session-secret");
    expect((await stat(cachePath)).mode & 0o777).toBe(0o600);
    expect(
      await authenticateT3OAuth(origin, { ...options, fetcher: longLived }),
    ).toBe("oauth-session-secret");
    expect(paths).toEqual(["/oauth/mcp/register", "/oauth/mcp/token"]);

    await forgetT3OAuthToken(cachePath);
    expect(await readFile(cachePath, "utf8")).not.toContain(
      "oauth-session-secret",
    );
    await authenticateT3OAuth(origin, { ...options, fetcher: longLived });
    expect(paths).toEqual([
      "/oauth/mcp/register",
      "/oauth/mcp/token",
      "/oauth/mcp/token",
    ]);
    expect(clientIds).toEqual(["kept-client", "kept-client"]);
  });

  it("registers a loopback client, uses PKCE S256 and exchanges the one-use code", async () => {
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    let challenge = "";
    const token = await authenticateT3OAuth(origin, {
      fetcher: async (input, init) => {
        const url = String(input);
        requests.push({ url, init });
        if (url.endsWith("/oauth/mcp/register"))
          return Response.json({ client_id: "public-client" }, { status: 201 });
        if (url.endsWith("/oauth/mcp/token")) return responseForToken();
        return Response.json({});
      },
      onAuthorize: async (url) => {
        expect(url.origin).toBe(origin);
        expect(url.pathname).toBe("/oauth/mcp/authorize");
        expect(url.searchParams.get("response_type")).toBe("code");
        expect(url.searchParams.get("client_id")).toBe("public-client");
        expect(url.searchParams.get("resource")).toBe(`${origin}/mcp`);
        expect(url.searchParams.get("code_challenge_method")).toBe("S256");
        challenge = url.searchParams.get("code_challenge")!;
        expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const callback = await callbackFrom(url, {
          state: url.searchParams.get("state")!,
          code: "single-use-code",
        });
        expect(callback.status).toBe(200);
        expect(await callback.text()).not.toContain("single-use-code");
      },
    });

    expect(token).toBe("oauth-session-secret");
    expect(requests.map(({ url }) => new URL(url).pathname)).toEqual([
      "/oauth/mcp/register",
      "/oauth/mcp/token",
    ]);
    const registration = JSON.parse(String(requests[0]!.init?.body)) as {
      client_name: string;
      redirect_uris: string[];
      token_endpoint_auth_method: string;
    };
    expect(registration).toMatchObject({
      client_name: "Petals",
      token_endpoint_auth_method: "none",
    });
    const redirect = new URL(registration.redirect_uris[0]!);
    expect(redirect.hostname).toBe("127.0.0.1");
    expect(redirect.port).toBeTruthy();
    expect(redirect.pathname).toBe("/oauth/callback");

    const tokenRequest = requests[1]!.init!;
    expect(new Headers(tokenRequest.headers).get("content-type")).toBe(
      "application/x-www-form-urlencoded",
    );
    const form = new URLSearchParams(String(tokenRequest.body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("single-use-code");
    expect(form.get("resource")).toBe(`${origin}/mcp`);
    expect(form.get("client_id")).toBe("public-client");
    expect(form.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      createHash("sha256")
        .update(form.get("code_verifier")!)
        .digest("base64url"),
    ).toBe(challenge);
  });

  it("ignores bad callbacks until a valid state callback arrives", async () => {
    const oauth = (params: (url: URL) => Promise<void>) =>
      authenticateT3OAuth(origin, {
        fetcher: async (input) =>
          String(input).endsWith("/register")
            ? Response.json({ client_id: "client" })
            : responseForToken(),
        onAuthorize: params,
        timeoutMs: 1000,
      });

    await expect(
      oauth(async (url) => {
        const badState = new URL(url.searchParams.get("redirect_uri")!);
        badState.searchParams.set("state", "wrong");
        badState.searchParams.set("code", "bad-state-code");
        badState.searchParams.set("iss", url.origin);
        expect((await fetch(badState)).status).toBe(400);

        const malformed = new URL(url.searchParams.get("redirect_uri")!);
        malformed.searchParams.set("state", url.searchParams.get("state")!);
        malformed.searchParams.set("iss", "http://127.0.0.1:3774");
        malformed.searchParams.set("code", "untrusted-code");
        expect((await fetch(malformed)).status).toBe(400);

        const duplicate = new URL(url.searchParams.get("redirect_uri")!);
        duplicate.searchParams.set("state", url.searchParams.get("state")!);
        duplicate.searchParams.set("iss", url.origin);
        duplicate.searchParams.set("code", "one");
        duplicate.searchParams.append("code", "two");
        expect((await fetch(duplicate)).status).toBe(400);

        const valid = new URL(url.searchParams.get("redirect_uri")!);
        valid.searchParams.set("state", url.searchParams.get("state")!);
        valid.searchParams.set("iss", url.origin);
        valid.searchParams.set("code", "valid-one-use-code");
        expect((await fetch(valid)).status).toBe(200);
      }),
    ).resolves.toBe("oauth-session-secret");

    await expect(
      oauth(async (url) => {
        const redirect = new URL(url.searchParams.get("redirect_uri")!);
        redirect.searchParams.set("state", url.searchParams.get("state")!);
        redirect.searchParams.set("error", "access_denied");
        redirect.searchParams.set("iss", url.origin);
        expect((await fetch(redirect)).status).toBe(400);
      }),
    ).rejects.toThrow("denied");

    await expect(
      oauth(async (url) => {
        const redirect = new URL(url.searchParams.get("redirect_uri")!);
        const invalidMethod = await fetch(redirect, { method: "POST" });
        expect(invalidMethod.status).toBe(405);
        redirect.searchParams.set("state", url.searchParams.get("state")!);
        redirect.searchParams.set("code", "one-use");
        redirect.searchParams.set("iss", url.origin);
        expect((await fetch(redirect)).status).toBe(200);
      }),
    ).resolves.toBe("oauth-session-secret");
  });

  it("fails closed on non-loopback origins and incomplete access metadata", async () => {
    let requests = 0;
    const fetcher = async () => {
      requests++;
      return Response.json({ client_id: "client" });
    };
    await expect(
      authenticateT3OAuth("https://example.com", { fetcher }),
    ).rejects.toThrow("loopback");
    expect(requests).toBe(0);

    await expect(
      authenticateT3OAuth(origin, {
        fetcher: async (input) =>
          String(input).endsWith("/register")
            ? Response.json({ client_id: "client" })
            : Response.json({
                access_token: "must-not-be-accepted",
                token_type: "Bearer",
                expires_in: 60,
                scope: "orchestration:read orchestration:operate",
              }),
        onAuthorize: (url) =>
          callbackFrom(url, {
            state: url.searchParams.get("state")!,
            code: "code",
          }).then(() => undefined),
      }),
    ).rejects.toThrow("required Full access");
  });

  it("times out and closes the temporary callback listener", async () => {
    await expect(
      authenticateT3OAuth(origin, {
        fetcher: async () => Response.json({ client_id: "client" }),
        onAuthorize: () => new Promise<void>(() => {}),
        timeoutMs: 5,
      }),
    ).rejects.toThrow("timed out");
  });

  it("bounds registration and token exchange under one deadline and closes the listener", async () => {
    let registrationCallback = "";
    let registrationSignal: AbortSignal | undefined;
    const stalledRegistration = authenticateT3OAuth(origin, {
      fetcher: async (_input, init) => {
        registrationSignal = init?.signal as AbortSignal;
        const body = JSON.parse(String(init?.body)) as {
          redirect_uris: string[];
        };
        registrationCallback = body.redirect_uris[0]!;
        return new Promise<Response>(() => {});
      },
      timeoutMs: 30,
    });
    await expect(stalledRegistration).rejects.toThrow("timed out");
    expect(registrationSignal?.aborted).toBe(true);
    await expect(fetch(registrationCallback)).rejects.toThrow();

    let exchangeCallback = "";
    let submittedVerifier = "";
    let exchangeSignal: AbortSignal | undefined;
    const stalledExchange = authenticateT3OAuth(origin, {
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith("/register")) {
          const body = JSON.parse(String(init?.body)) as {
            redirect_uris: string[];
          };
          exchangeCallback = body.redirect_uris[0]!;
          return Response.json({ client_id: "client" });
        }
        exchangeSignal = init?.signal as AbortSignal;
        submittedVerifier = new URLSearchParams(String(init?.body)).get(
          "code_verifier",
        )!;
        return new Promise<Response>(() => {});
      },
      onAuthorize: async (url) => {
        const callback = new URL(url.searchParams.get("redirect_uri")!);
        callback.searchParams.set("state", url.searchParams.get("state")!);
        callback.searchParams.set("iss", url.origin);
        callback.searchParams.set("code", "exchange-stall-code");
        expect((await fetch(callback)).status).toBe(200);
      },
      timeoutMs: 100,
    });
    let exchangeError: unknown;
    try {
      await stalledExchange;
    } catch (error) {
      exchangeError = error;
    }
    expect(exchangeError).toBeInstanceOf(Error);
    expect((exchangeError as Error).message).toContain("timed out");
    expect((exchangeError as Error).message).not.toContain(
      "exchange-stall-code",
    );
    expect((exchangeError as Error).message).not.toContain(submittedVerifier);
    expect(exchangeSignal?.aborted).toBe(true);
    await expect(fetch(exchangeCallback)).rejects.toThrow();
  });

  it("aborts accepted registration and exchange HTTP requests that never respond", async () => {
    let registrationCallback = "";
    let registrationAccepted!: () => void;
    let registrationClosed!: () => void;
    const registrationHit = new Promise<void>((resolve) => {
      registrationAccepted = resolve;
    });
    const registrationResponseClosed = new Promise<void>((resolve) => {
      registrationClosed = resolve;
    });
    const registrationServer = createHttpServer((request, response) => {
      response.once("close", registrationClosed);
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString()) as {
          redirect_uris: string[];
        };
        registrationCallback = body.redirect_uris[0]!;
        registrationAccepted();
      });
    });
    await new Promise<void>((resolve, reject) => {
      registrationServer.once("error", reject);
      registrationServer.listen(0, "127.0.0.1", resolve);
    });
    const registrationAddress = registrationServer.address();
    if (!registrationAddress || typeof registrationAddress === "string")
      throw new Error("OAuth test server did not bind.");
    try {
      await expect(
        authenticateT3OAuth(`http://127.0.0.1:${registrationAddress.port}`, {
          timeoutMs: 50,
        }),
      ).rejects.toThrow("timed out");
      await registrationHit;
      await registrationResponseClosed;
      await expect(fetch(registrationCallback)).rejects.toThrow();
    } finally {
      await new Promise<void>((resolve) => {
        registrationServer.close(() => resolve());
        registrationServer.closeAllConnections();
      });
    }

    let exchangeCallback = "";
    let exchangeAccepted!: () => void;
    let exchangeClosed!: () => void;
    const exchangeHit = new Promise<void>((resolve) => {
      exchangeAccepted = resolve;
    });
    const exchangeResponseClosed = new Promise<void>((resolve) => {
      exchangeClosed = resolve;
    });
    const exchangeServer = createHttpServer((request, response) => {
      if (request.url === "/oauth/mcp/register") {
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          const body = JSON.parse(Buffer.concat(chunks).toString()) as {
            redirect_uris: string[];
          };
          exchangeCallback = body.redirect_uris[0]!;
          response.writeHead(201, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ client_id: "client" }));
        });
        return;
      }
      response.once("close", exchangeClosed);
      request.resume();
      request.once("end", exchangeAccepted);
    });
    await new Promise<void>((resolve, reject) => {
      exchangeServer.once("error", reject);
      exchangeServer.listen(0, "127.0.0.1", resolve);
    });
    const exchangeAddress = exchangeServer.address();
    if (!exchangeAddress || typeof exchangeAddress === "string")
      throw new Error("OAuth test server did not bind.");
    try {
      await expect(
        authenticateT3OAuth(`http://127.0.0.1:${exchangeAddress.port}`, {
          timeoutMs: 150,
          onAuthorize: async (url) => {
            const callback = new URL(url.searchParams.get("redirect_uri")!);
            callback.searchParams.set("state", url.searchParams.get("state")!);
            callback.searchParams.set("iss", url.origin);
            callback.searchParams.set("code", "test-code");
            expect((await fetch(callback)).status).toBe(200);
          },
        }),
      ).rejects.toThrow("timed out");
      await exchangeHit;
      await exchangeResponseClosed;
      await expect(fetch(exchangeCallback)).rejects.toThrow();
    } finally {
      await new Promise<void>((resolve) => {
        exchangeServer.close(() => resolve());
        exchangeServer.closeAllConnections();
      });
    }
  });

  it("does not hang callback cleanup on a client with incomplete HTTP headers", async () => {
    let socketClosed!: () => void;
    const closed = new Promise<void>((resolve) => {
      socketClosed = resolve;
    });
    const authentication = authenticateT3OAuth(origin, {
      fetcher: async () => Response.json({ client_id: "client" }),
      timeoutMs: 40,
      onAuthorize: async (url) => {
        const callback = new URL(url.searchParams.get("redirect_uri")!);
        const socket = createConnection({
          host: callback.hostname,
          port: Number(callback.port),
        });
        socket.once("close", socketClosed);
        socket.on("error", () => {});
        await new Promise<void>((resolve, reject) => {
          socket.once("connect", resolve);
          socket.once("error", reject);
        });
        socket.write(
          `GET ${callback.pathname}?state=unfinished HTTP/1.1\r\nHost: ${callback.host}\r\n`,
        );
      },
    });
    await expect(authentication).rejects.toThrow("timed out");
    await closed;
  });

  it("closes the temporary callback listener when cancelled", async () => {
    const controller = new AbortController();
    await expect(
      authenticateT3OAuth(origin, {
        fetcher: async () => Response.json({ client_id: "client" }),
        onAuthorize: () => controller.abort(),
        signal: controller.signal,
      }),
    ).rejects.toThrow("cancelled");
  });
});
