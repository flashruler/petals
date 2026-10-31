import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo, isIP } from "node:net";
import { dirname } from "node:path";

const FULL_ACCESS_SCOPES = [
  "orchestration:read",
  "orchestration:operate",
  "settings:write",
  "source-control:write",
];

export type T3OAuthOptions = {
  fetcher?: typeof fetch;
  onAuthorize?: (url: URL) => void | Promise<void>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** File that keeps the client registration and token across restarts. */
  cachePath?: string;
};

type OAuthCache = {
  origin: string;
  clientId: string;
  port: number;
  accessToken?: string;
  expiresAt?: number;
};

async function readCache(
  path: string,
  origin: string,
): Promise<OAuthCache | undefined> {
  try {
    const cache = JSON.parse(await readFile(path, "utf8")) as OAuthCache;
    if (
      cache.origin !== origin ||
      typeof cache.clientId !== "string" ||
      !cache.clientId ||
      !Number.isInteger(cache.port) ||
      cache.port <= 0 ||
      cache.port > 65535
    )
      return undefined;
    return cache;
  } catch {
    return undefined;
  }
}

async function writeCache(path: string, cache: OAuthCache): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(cache), { mode: 0o600 });
}

/** Drops a rejected token but keeps the client so re-approval reuses it. */
export async function forgetT3OAuthToken(path: string): Promise<void> {
  try {
    const {
      accessToken: _token,
      expiresAt: _expiry,
      ...client
    } = JSON.parse(await readFile(path, "utf8")) as OAuthCache;
    await writeCache(path, client);
  } catch {
    await rm(path, { force: true });
  }
}

export function validateT3OAuthOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("T3 server origin must be a loopback HTTP(S) origin.");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const ipVersion = isIP(hostname);
  const loopback =
    hostname === "localhost" ||
    (ipVersion === 4 && hostname.split(".")[0] === "127") ||
    (ipVersion === 6 && hostname === "::1");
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

function randomVerifier(): string {
  return randomBytes(32).toString("base64url");
}

function responseJson(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function requireOk(response: Response, action: string): Promise<void> {
  if (!response.ok)
    throw new Error(`T3 OAuth ${action} failed (HTTP ${response.status}).`);
}

export async function authenticateT3OAuth(
  inputOrigin: string,
  options: T3OAuthOptions = {},
): Promise<string> {
  const origin = validateT3OAuthOrigin(inputOrigin);
  const cached = options.cachePath
    ? await readCache(options.cachePath, origin)
    : undefined;
  if (
    cached?.accessToken &&
    typeof cached.expiresAt === "number" &&
    cached.expiresAt > Date.now() + 60_000
  )
    return cached.accessToken;
  // Removed until sign-in succeeds, so a client T3 no longer knows re-registers next start.
  if (options.cachePath) await rm(options.cachePath, { force: true });
  const fetcher = options.fetcher ?? fetch;
  const state = randomBytes(32).toString("base64url");
  const verifier = randomVerifier();
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const callback = createServer();
  let resolveCode!: (code: string) => void;
  let rejectCode!: (error: Error) => void;
  const codePromise = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  void codePromise.catch(() => undefined);
  let rejectFailure!: (error: Error) => void;
  const failurePromise = new Promise<never>((_resolve, reject) => {
    rejectFailure = reject;
  });
  void failurePromise.catch(() => undefined);
  const controller = new AbortController();
  let lifecycleError: Error | undefined;
  const fail = (error: Error) => {
    if (lifecycleError) return;
    lifecycleError = error;
    controller.abort(error);
    rejectFailure(error);
    rejectCode(error);
  };
  const withinDeadline = <T>(promise: Promise<T>) =>
    Promise.race([promise, failurePromise]);
  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  let timer: NodeJS.Timeout | undefined;
  const abortHandler = () => fail(new Error("T3 sign-in was cancelled."));
  let closePromise: Promise<void> | undefined;
  const closeCallback = () => {
    if (closePromise) return closePromise;
    closePromise = new Promise<void>((resolve) => {
      if (callback.listening) {
        callback.close(() => resolve());
        callback.closeAllConnections();
      } else {
        callback.closeAllConnections();
        resolve();
      }
    });
    return closePromise;
  };
  let redirectUri = "";
  callback.on("request", (request, response) => {
    let url: URL;
    try {
      url = new URL(request.url ?? "/", "http://127.0.0.1");
    } catch {
      response.writeHead(400).end("Invalid T3 sign-in callback.");
      return;
    }
    if (request.method !== "GET") {
      response
        .writeHead(405, { Allow: "GET" })
        .end("Use the T3 sign-in callback.");
      return;
    }
    if (url.pathname !== "/oauth/callback") {
      response.writeHead(404).end("Not found.");
      return;
    }
    if (
      url.searchParams.get("state") !== state ||
      url.searchParams.getAll("state").length !== 1
    ) {
      response.writeHead(400).end("T3 sign-in state did not match.");
      return;
    }
    if (
      url.searchParams.get("iss") !== origin ||
      url.searchParams.getAll("iss").length !== 1
    ) {
      response
        .writeHead(400)
        .end("T3 sign-in issuer did not match this server.");
      return;
    }
    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    const errors = url.searchParams.getAll("error");
    const codes = url.searchParams.getAll("code");
    const validOAuthErrors = new Set([
      "access_denied",
      "invalid_request",
      "unsupported_response_type",
      "invalid_target",
    ]);
    if (
      error &&
      errors.length === 1 &&
      codes.length === 0 &&
      validOAuthErrors.has(error)
    ) {
      response
        .writeHead(400)
        .end(
          "T3 sign-in was not completed. Return to Petals to try again.",
          () =>
            fail(
              new Error("T3 sign-in was denied or could not be authorized."),
            ),
        );
      return;
    }
    if (!code || codes.length !== 1 || errors.length !== 0) {
      response.writeHead(400).end("Invalid T3 sign-in callback.");
      return;
    }
    response
      .writeHead(200, { "Content-Type": "text/plain; charset=utf-8" })
      .end("Petals is connected to T3. You may close this window.", () =>
        resolveCode(code),
      );
  });

  try {
    if (options.signal?.aborted) throw new Error("T3 sign-in was cancelled.");
    options.signal?.addEventListener("abort", abortHandler, { once: true });
    if (options.signal?.aborted) throw new Error("T3 sign-in was cancelled.");
    timer = setTimeout(
      () =>
        fail(new Error("T3 sign-in timed out. Restart Petals to try again.")),
      timeoutMs,
    );
    const listen = (port: number) =>
      withinDeadline(
        new Promise<AddressInfo>((resolve, reject) => {
          callback.once("error", reject);
          callback.listen(port, "127.0.0.1", () => {
            const listening = callback.address();
            if (!listening || typeof listening === "string") {
              reject(new Error("T3 callback listener failed."));
              return;
            }
            resolve(listening);
          });
        }),
      );
    // The registered redirect URI pins the port, so reuse it to reuse the client.
    let address: AddressInfo | undefined;
    if (cached) address = await listen(cached.port).catch(() => undefined);
    address ??= await listen(0);
    redirectUri = `http://127.0.0.1:${address.port}/oauth/callback`;

    let clientId =
      cached && address.port === cached.port ? cached.clientId : "";
    if (!clientId) {
      const registration = await withinDeadline(
        fetcher(`${origin}/oauth/mcp/register`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            client_name: "Petals",
            redirect_uris: [redirectUri],
            token_endpoint_auth_method: "none",
          }),
          signal: controller.signal,
        }),
      );
      await requireOk(registration, "client registration");
      const registered = responseJson(
        await withinDeadline(registration.json()),
      );
      if (
        typeof registered.client_id !== "string" ||
        registered.client_id.length === 0
      )
        throw new Error("T3 OAuth registration returned an invalid client.");
      clientId = registered.client_id;
    }

    const authorization = new URL(`${origin}/oauth/mcp/authorize`);
    authorization.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
      resource: `${origin}/mcp`,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    let authorizationNotice: Promise<void>;
    if (options.onAuthorize) {
      authorizationNotice = Promise.resolve(options.onAuthorize(authorization));
    } else {
      console.log("Approve Petals with Full access in the T3 browser page:");
      console.log(authorization.toString());
      authorizationNotice = Promise.resolve();
    }

    const code = await withinDeadline(
      Promise.race([codePromise, authorizationNotice.then(() => codePromise)]),
    );
    await closeCallback();

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: verifier,
      resource: `${origin}/mcp`,
    });
    const tokenResponse = await withinDeadline(
      fetcher(`${origin}/oauth/mcp/token`, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: controller.signal,
      }),
    );
    await requireOk(tokenResponse, "token exchange");
    const token = responseJson(await withinDeadline(tokenResponse.json()));
    const scopes =
      typeof token.scope === "string" ? token.scope.split(" ") : [];
    if (
      typeof token.access_token !== "string" ||
      !token.access_token ||
      token.token_type !== "Bearer" ||
      typeof token.expires_in !== "number" ||
      !Number.isFinite(token.expires_in) ||
      token.expires_in <= 0 ||
      scopes.length !== FULL_ACCESS_SCOPES.length ||
      FULL_ACCESS_SCOPES.some((scope) => !scopes.includes(scope))
    )
      throw new Error(
        `T3 did not grant the required Full access session (granted scopes: ${scopes.join(" ") || "none"}).`,
      );
    if (options.cachePath)
      // A lost cache only costs a re-approval next start.
      await writeCache(options.cachePath, {
        origin,
        clientId,
        port: address.port,
        accessToken: token.access_token,
        expiresAt: Date.now() + token.expires_in * 1000,
      }).catch(() => undefined);
    return token.access_token;
  } catch (error) {
    if (lifecycleError) throw lifecycleError;
    if (options.signal?.aborted) throw new Error("T3 sign-in was cancelled.");
    if (error instanceof Error && error.message.startsWith("T3 ")) throw error;
    throw new Error(
      "Could not complete T3 sign-in. Check the T3 page and try again.",
    );
  } finally {
    if (timer) clearTimeout(timer);
    options.signal?.removeEventListener("abort", abortHandler);
    await closeCallback();
  }
}
