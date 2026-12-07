import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";

import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import {
  bootstrapRemoteBearerSession,
  fetchRemoteSessionState,
} from "@t3tools/client-runtime/authorization";
import {
  ExecutionEnvironmentDescriptor,
  type AuthAccessTokenResult as AuthAccessTokenResultType,
  type AuthEnvironmentScope,
  type ExecutionEnvironmentDescriptor as ExecutionEnvironmentDescriptorType,
} from "@t3tools/contracts";
import { DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS } from "@t3tools/shared/desktopBootstrapToken";
import { DESKTOP_READINESS_PROOF_PATH } from "@t3tools/shared/desktopReadinessProof";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const decodeDescriptor = Schema.decodeUnknownSync(ExecutionEnvironmentDescriptor);

export function deriveDesktopBootstrapTokenSync(
  secret: string,
  nowMs: number = Date.now(),
): string {
  const window = Math.floor(nowMs / DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS);
  return NodeCrypto.createHmac("sha256", secret)
    .update(`t3-desktop-bootstrap:${window}`)
    .digest("hex");
}

export function deriveDesktopReadinessProofSync(secret: string, challenge: string): string {
  return NodeCrypto.createHmac("sha256", secret)
    .update(`t3-desktop-readiness:${challenge}`)
    .digest("hex");
}

export interface LoopbackHttpResponse {
  readonly statusCode: number;
  readonly body: string;
}

export async function loopbackHttpRequest(options: {
  readonly host: string;
  readonly port: number;
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs?: number;
}): Promise<LoopbackHttpResponse> {
  return new Promise((resolve, reject) => {
    const req = NodeHttp.request(
      {
        host: options.host,
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
        timeout: options.timeoutMs ?? 5_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.once("timeout", () => {
      req.destroy(new Error(`Loopback HTTP ${options.method} ${options.path} timed out.`));
    });
    req.once("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

export async function verifyServerReadinessProof(
  host: string,
  port: number,
  readinessSecret: string,
  timeoutMs = 2_000,
): Promise<boolean> {
  const challenge = NodeCrypto.randomBytes(16).toString("hex");
  const expected = deriveDesktopReadinessProofSync(readinessSecret, challenge);
  try {
    const response = await loopbackHttpRequest({
      host,
      port,
      method: "GET",
      path: `${DESKTOP_READINESS_PROOF_PATH}?challenge=${encodeURIComponent(challenge)}`,
      timeoutMs,
    });
    if (response.statusCode !== 200) {
      return false;
    }
    const actual = response.body.trim();
    if (actual.length !== expected.length) {
      return false;
    }
    return NodeCrypto.timingSafeEqual(Buffer.from(actual, "utf8"), Buffer.from(expected, "utf8"));
  } catch {
    return false;
  }
}

export async function fetchLoopbackEnvironmentDescriptor(
  host: string,
  port: number,
  timeoutMs = 5_000,
): Promise<ExecutionEnvironmentDescriptorType> {
  const response = await loopbackHttpRequest({
    host,
    port,
    method: "GET",
    path: "/.well-known/t3/environment",
    headers: { accept: "application/json" },
    timeoutMs,
  });
  if (response.statusCode !== 200) {
    throw new Error(
      `Failed to fetch environment descriptor from http://${host}:${port}: HTTP ${response.statusCode}`,
    );
  }
  return decodeDescriptor(JSON.parse(response.body));
}

export function readManagedSession(httpBaseUrl: string, bearerToken: string) {
  return Effect.runPromise(
    fetchRemoteSessionState({ httpBaseUrl, bearerToken }).pipe(
      Effect.provide(NodeHttpClient.layerNodeHttp),
    ),
  );
}

export async function exchangeBootstrapTokenForBearer(options: {
  readonly host: string;
  readonly port: number;
  readonly bootstrapSecret?: string;
  readonly staticBootstrapToken?: string;
  readonly scopes?: ReadonlyArray<AuthEnvironmentScope>;
  readonly clientLabel?: string;
  readonly timeoutMs?: number;
}): Promise<AuthAccessTokenResultType> {
  const credential =
    options.bootstrapSecret !== undefined
      ? deriveDesktopBootstrapTokenSync(options.bootstrapSecret, Date.now())
      : options.staticBootstrapToken;
  if (!credential) {
    throw new Error("Missing bootstrap credential for token exchange.");
  }

  return Effect.runPromise(
    bootstrapRemoteBearerSession({
      httpBaseUrl: `http://${options.host}:${options.port}`,
      credential,
      ...(options.scopes ? { scopes: options.scopes } : {}),
      clientMetadata: {
        surface: "cli",
        deviceType: "desktop",
        label: options.clientLabel ?? "VS3 Code",
      },
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    }).pipe(Effect.provide(NodeHttpClient.layerNodeHttp)),
  );
}

export async function probeAuthenticatedSession(
  host: string,
  port: number,
  bearerToken?: string,
  timeoutMs = 5_000,
): Promise<{ readonly statusCode: number; readonly authenticated: boolean }> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (bearerToken) {
    headers.authorization = `Bearer ${bearerToken}`;
  }
  const response = await loopbackHttpRequest({
    host,
    port,
    method: "GET",
    path: "/api/auth/session",
    headers,
    timeoutMs,
  });
  if (response.statusCode !== 200) {
    return { statusCode: response.statusCode, authenticated: false };
  }
  try {
    const parsed = JSON.parse(response.body) as { readonly authenticated?: unknown };
    return { statusCode: 200, authenticated: parsed.authenticated === true };
  } catch {
    return { statusCode: 200, authenticated: false };
  }
}
