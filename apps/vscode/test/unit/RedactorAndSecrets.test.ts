import { it as effectIt } from "@effect/vitest";
import { BearerConnectionCredential, CredentialStore } from "@t3tools/client-runtime/connection";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import {
  InMemorySecretStorage,
  SecretStorageAdapter,
} from "../../src/auth/SecretStorageAdapter.ts";
import { OutputLogger } from "../../src/diagnostics/OutputLogger.ts";
import { SecretRedactor } from "../../src/diagnostics/Redactor.ts";

describe("SecretRedactor and SecretStorageAdapter", () => {
  it("redacts registered secrets and sensitive auth patterns from logs", () => {
    const redactor = new SecretRedactor();
    const lines: string[] = [];
    const logger = new OutputLogger(
      {
        appendLine: (line) => lines.push(line),
        show: () => undefined,
        dispose: () => undefined,
      },
      redactor,
    );

    const secret = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    redactor.registerSecret(secret);

    logger.info("Auth", `Authorization: Bearer super_secret_token_value_123456`);
    logger.info("Bootstrap", `desktopBootstrapSecret=${secret} wsTicket=ticket_abc123456`);
    logger.info("Url", `http://127.0.0.1:13773/pair#token=PAIRING99999`);

    const combined = lines.join("\n");
    expect(combined).not.toContain(secret);
    expect(combined).not.toContain("super_secret_token_value_123456");
    expect(combined).not.toContain("ticket_abc123456");
    expect(combined).not.toContain("PAIRING99999");
    expect(combined).toContain("[REDACTED]");
  });

  effectIt.effect(
    "persists server secrets and credentials in SecretStorage and registers them for redaction",
    () =>
      Effect.gen(function* () {
        const storage = new InMemorySecretStorage();
        const redactor = new SecretRedactor();
        const adapter = new SecretStorageAdapter(storage, redactor);

        const first = yield* Effect.promise(() =>
          adapter.getOrCreateServerSecrets("/tmp/vs3-isolated-state"),
        );
        const second = yield* Effect.promise(() =>
          adapter.getOrCreateServerSecrets("/tmp/vs3-isolated-state"),
        );
        expect(second).toEqual(first);
        expect(redactor.redact(`leak ${first.bootstrapSecret} ${first.readinessSecret}`)).toBe(
          "leak [REDACTED] [REDACTED]",
        );

        const credLayer = adapter.makeCredentialStoreLayer();
        const roundtrip = yield* Effect.gen(function* () {
          const store = yield* CredentialStore.ConnectionCredentialStore;
          yield* store.put(
            "conn-1",
            new BearerConnectionCredential({ token: "secret-bearer-token-xyz" }),
          );
          return yield* store.get("conn-1");
        }).pipe(Effect.provide(credLayer));

        expect(Option.isSome(roundtrip)).toBe(true);
        if (Option.isSome(roundtrip) && roundtrip.value._tag === "BearerConnectionCredential") {
          expect(roundtrip.value.token).toBe("secret-bearer-token-xyz");
        }
        expect(redactor.redact("secret-bearer-token-xyz")).toBe("[REDACTED]");
      }),
  );
});
