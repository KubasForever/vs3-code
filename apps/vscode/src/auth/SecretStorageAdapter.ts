import * as NodeCrypto from "node:crypto";

import {
  BearerConnectionCredential,
  ConnectionTransientError,
  CredentialStore,
  DpopConnectionCredential,
  type ConnectionAttemptError,
  type ConnectionCredential,
} from "@t3tools/client-runtime/connection";
import { TokenStore } from "@t3tools/client-runtime/authorization";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import type { SecretRedactor } from "../diagnostics/Redactor.ts";

export interface SecretStorageLike {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

export class InMemorySecretStorage implements SecretStorageLike {
  readonly #store = new Map<string, string>();

  async get(key: string): Promise<string | undefined> {
    return this.#store.get(key);
  }

  async store(key: string, value: string): Promise<void> {
    this.#store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.#store.delete(key);
  }

  keys(): ReadonlyArray<string> {
    return Array.from(this.#store.keys());
  }
}

export interface ManagedServerSecrets {
  readonly bootstrapSecret: string;
  readonly readinessSecret: string;
}

const KEY_PREFIX = "vs3code";

function stateDirHash(stateDir: string): string {
  return NodeCrypto.createHash("sha256").update(stateDir).digest("hex").slice(0, 16);
}

function toAttemptError(detail: string, cause: unknown): ConnectionAttemptError {
  const suffix = cause instanceof Error ? `: ${cause.message}` : "";
  return new ConnectionTransientError({ reason: "transport", detail: `${detail}${suffix}` });
}

export class SecretStorageAdapter {
  readonly #storage: SecretStorageLike;
  readonly #redactor: SecretRedactor;

  constructor(storage: SecretStorageLike, redactor: SecretRedactor) {
    this.#storage = storage;
    this.#redactor = redactor;
  }

  async getOrCreateServerSecrets(stateDir: string): Promise<ManagedServerSecrets> {
    const key = `${KEY_PREFIX}:server-secrets:${stateDirHash(stateDir)}`;
    const existing = await this.#storage.get(key);
    if (existing) {
      try {
        const parsed = JSON.parse(existing) as Partial<ManagedServerSecrets>;
        if (
          typeof parsed.bootstrapSecret === "string" &&
          parsed.bootstrapSecret.length >= 32 &&
          typeof parsed.readinessSecret === "string" &&
          parsed.readinessSecret.length >= 32
        ) {
          this.#redactor.registerSecret(parsed.bootstrapSecret);
          this.#redactor.registerSecret(parsed.readinessSecret);
          return {
            bootstrapSecret: parsed.bootstrapSecret,
            readinessSecret: parsed.readinessSecret,
          };
        }
      } catch {
        // Fall through to regenerate corrupted entry.
      }
    }

    const secrets: ManagedServerSecrets = {
      bootstrapSecret: NodeCrypto.randomBytes(32).toString("hex"),
      readinessSecret: NodeCrypto.randomBytes(32).toString("hex"),
    };
    this.#redactor.registerSecret(secrets.bootstrapSecret);
    this.#redactor.registerSecret(secrets.readinessSecret);
    await this.#storage.store(key, JSON.stringify(secrets));
    return secrets;
  }

  async deleteServerSecrets(stateDir: string): Promise<void> {
    const key = `${KEY_PREFIX}:server-secrets:${stateDirHash(stateDir)}`;
    await this.#storage.delete(key);
  }

  makeCredentialStoreLayer(): Layer.Layer<CredentialStore.ConnectionCredentialStore> {
    const storage = this.#storage;
    const redactor = this.#redactor;
    const keyFor = (connectionId: string) => `${KEY_PREFIX}:cred:${connectionId}`;

    const service: CredentialStore.ConnectionCredentialStore["Service"] = {
      get: (connectionId) =>
        Effect.tryPromise({
          try: async () => {
            const raw = await storage.get(keyFor(connectionId));
            if (!raw) {
              return Option.none<ConnectionCredential>();
            }
            const parsed = JSON.parse(raw) as
              | { readonly _tag: "BearerConnectionCredential"; readonly token: string }
              | {
                  readonly _tag: "DpopConnectionCredential";
                  readonly accessToken: string;
                  readonly expiresAtEpochMs: number;
                };
            if (parsed._tag === "BearerConnectionCredential" && typeof parsed.token === "string") {
              redactor.registerSecret(parsed.token);
              return Option.some(new BearerConnectionCredential({ token: parsed.token }));
            }
            if (
              parsed._tag === "DpopConnectionCredential" &&
              typeof parsed.accessToken === "string" &&
              typeof parsed.expiresAtEpochMs === "number"
            ) {
              redactor.registerSecret(parsed.accessToken);
              return Option.some(
                new DpopConnectionCredential({
                  accessToken: parsed.accessToken,
                  expiresAtEpochMs: parsed.expiresAtEpochMs,
                }),
              );
            }
            return Option.none<ConnectionCredential>();
          },
          catch: (cause) =>
            toAttemptError("Failed to read connection credential from SecretStorage.", cause),
        }),

      put: (connectionId, credential) =>
        Effect.tryPromise({
          try: async () => {
            if (credential._tag === "BearerConnectionCredential") {
              redactor.registerSecret(credential.token);
              await storage.store(
                keyFor(connectionId),
                JSON.stringify({ _tag: credential._tag, token: credential.token }),
              );
              return;
            }
            redactor.registerSecret(credential.accessToken);
            await storage.store(
              keyFor(connectionId),
              JSON.stringify({
                _tag: credential._tag,
                accessToken: credential.accessToken,
                expiresAtEpochMs: credential.expiresAtEpochMs,
              }),
            );
          },
          catch: (cause) =>
            toAttemptError("Failed to store connection credential in SecretStorage.", cause),
        }),

      remove: (connectionId) =>
        Effect.tryPromise({
          try: async () => {
            await storage.delete(keyFor(connectionId));
          },
          catch: (cause) =>
            toAttemptError("Failed to delete connection credential from SecretStorage.", cause),
        }),
    };

    return Layer.succeed(CredentialStore.ConnectionCredentialStore, service);
  }

  makeDpopTokenStoreLayer(): Layer.Layer<TokenStore.RemoteDpopAccessTokenStore> {
    const storage = this.#storage;
    const redactor = this.#redactor;
    const keyFor = (environmentId: string) => `${KEY_PREFIX}:dpop-access:${environmentId}`;

    const service: TokenStore.RemoteDpopAccessTokenStore["Service"] = {
      get: (environmentId) =>
        Effect.tryPromise({
          try: async () => {
            const raw = await storage.get(keyFor(environmentId));
            if (!raw) {
              return Option.none<TokenStore.RemoteDpopAccessToken>();
            }
            const parsed = JSON.parse(raw) as TokenStore.RemoteDpopAccessToken;
            redactor.registerSecret(parsed.accessToken);
            return Option.some(new TokenStore.RemoteDpopAccessToken(parsed));
          },
          catch: (cause) =>
            toAttemptError("Failed to read DPoP access token from SecretStorage.", cause),
        }),

      put: (token) =>
        Effect.tryPromise({
          try: async () => {
            redactor.registerSecret(token.accessToken);
            await storage.store(keyFor(token.environmentId), JSON.stringify(token));
          },
          catch: (cause) =>
            toAttemptError("Failed to store DPoP access token in SecretStorage.", cause),
        }),

      remove: (environmentId) =>
        Effect.tryPromise({
          try: async () => {
            await storage.delete(keyFor(environmentId));
          },
          catch: (cause) =>
            toAttemptError("Failed to delete DPoP access token from SecretStorage.", cause),
        }),
    };

    return Layer.succeed(TokenStore.RemoteDpopAccessTokenStore, service);
  }
}
