import { clientRpcRequiredScopes } from "@t3tools/contracts";

export interface WorkspaceFolderSnapshot {
  readonly name: string;
  readonly scheme: string;
  readonly fsPath: string;
}

export interface WorkspaceTrustProvider {
  readonly isTrusted: boolean;
  readonly remoteName?: string | undefined;
  readonly allowRemoteHost?: boolean | undefined;
  readonly workspaceFolders: ReadonlyArray<WorkspaceFolderSnapshot>;
  onDidGrantWorkspaceTrust(listener: () => void): { dispose(): void };
}

export type WorkspaceClassification =
  | {
      readonly kind: "trusted-local";
      readonly roots: ReadonlyArray<string>;
      readonly multiRoot: boolean;
    }
  | {
      readonly kind: "trusted-remote";
      readonly remoteName: string;
      readonly roots: ReadonlyArray<string>;
      readonly multiRoot: boolean;
    }
  | { readonly kind: "trusted-empty" }
  | { readonly kind: "untrusted" }
  | { readonly kind: "unsupported-virtual"; readonly unsupportedSchemes: ReadonlyArray<string> };

export class WorkspaceUntrustedError extends Error {
  readonly code = "WORKSPACE_UNTRUSTED" as const;

  constructor(operation: string) {
    super(`Blocked '${operation}': workspace is in Restricted Mode (untrusted).`);
    this.name = "WorkspaceUntrustedError";
  }
}

export class UnsupportedWorkspaceError extends Error {
  readonly code = "UNSUPPORTED_WORKSPACE" as const;

  constructor(operation: string, reason: string) {
    super(`Blocked '${operation}': ${reason}`);
    this.name = "UnsupportedWorkspaceError";
  }
}

const READ_ONLY_SAFE_SCOPES = new Set<string>([
  "orchestration:read",
  "terminal:read",
  "filesystem:read",
  "access:read",
  "relay:read",
]);

export class TrustGuard {
  readonly #provider: WorkspaceTrustProvider;
  readonly #listeners = new Set<(classification: WorkspaceClassification) => void>();
  readonly #subscription: { dispose(): void };

  constructor(provider: WorkspaceTrustProvider) {
    this.#provider = provider;
    this.#subscription = provider.onDidGrantWorkspaceTrust(() => {
      const next = this.classify();
      for (const listener of this.#listeners) {
        listener(next);
      }
    });
  }

  get isTrusted(): boolean {
    return this.#provider.isTrusted;
  }

  classify(): WorkspaceClassification {
    if (!this.#provider.isTrusted) {
      return { kind: "untrusted" };
    }
    const folders = this.#provider.workspaceFolders;
    if (folders.length === 0) {
      return { kind: "trusted-empty" };
    }
    const unsupportedSchemes = Array.from(
      new Set(folders.filter((f) => f.scheme !== "file").map((f) => f.scheme)),
    );
    if (unsupportedSchemes.length > 0) {
      return { kind: "unsupported-virtual", unsupportedSchemes };
    }
    const remoteName = this.#provider.remoteName?.trim();
    if (remoteName) {
      return {
        kind: "trusted-remote",
        remoteName,
        roots: folders.map((f) => f.fsPath),
        multiRoot: folders.length > 1,
      };
    }
    return {
      kind: "trusted-local",
      roots: folders.map((f) => f.fsPath),
      multiRoot: folders.length > 1,
    };
  }

  assertCanStartManagedServer(options?: { readonly allowEmptyWindow?: boolean }): void {
    const state = this.classify();
    if (state.kind === "untrusted") {
      throw new WorkspaceUntrustedError("startManagedServer");
    }
    if (state.kind === "unsupported-virtual") {
      throw new UnsupportedWorkspaceError(
        "startManagedServer",
        `virtual workspace schemes (${state.unsupportedSchemes.join(", ")}) are not supported in M1`,
      );
    }
    if (state.kind === "trusted-remote" && this.#provider.allowRemoteHost !== true) {
      throw new UnsupportedWorkspaceError(
        "startManagedServer",
        `remote host "${state.remoteName}" is unverified in this alpha; enable vs3code.experimental.allowRemoteHost to opt in`,
      );
    }
    if (state.kind === "trusted-empty" && !options?.allowEmptyWindow) {
      throw new UnsupportedWorkspaceError(
        "startManagedServer",
        "no local workspace folder is open (open a trusted local folder to start the managed server)",
      );
    }
  }

  assertCanRunWorkspaceWrite(operation: string): void {
    const state = this.classify();
    if (state.kind === "untrusted") {
      throw new WorkspaceUntrustedError(operation);
    }
    if (state.kind === "unsupported-virtual") {
      throw new UnsupportedWorkspaceError(
        operation,
        `virtual workspace schemes (${state.unsupportedSchemes.join(", ")}) do not support local write operations`,
      );
    }
    if (state.kind === "trusted-remote" && this.#provider.allowRemoteHost !== true) {
      throw new UnsupportedWorkspaceError(
        operation,
        `remote host "${state.remoteName}" mutations are blocked in this alpha; enable vs3code.experimental.allowRemoteHost to opt in`,
      );
    }
  }

  assertCanInvokeRpc(method: string, input?: unknown): void {
    const scopes = clientRpcRequiredScopes(method, input);
    const requiresPrivilegedScope =
      scopes.length === 0 || scopes.some((scope) => !READ_ONLY_SAFE_SCOPES.has(scope));
    if (this.#provider.isTrusted) {
      const state = this.classify();
      if (state.kind === "unsupported-virtual") {
        throw new UnsupportedWorkspaceError(
          `rpc:${method}`,
          `virtual workspace schemes (${state.unsupportedSchemes.join(", ")}) are not supported in M1`,
        );
      }
      if (
        requiresPrivilegedScope &&
        state.kind === "trusted-remote" &&
        this.#provider.allowRemoteHost !== true
      ) {
        throw new UnsupportedWorkspaceError(
          `rpc:${method}`,
          `remote host "${state.remoteName}" mutations are blocked in this alpha`,
        );
      }
      return;
    }
    if (requiresPrivilegedScope) {
      throw new WorkspaceUntrustedError(`rpc:${method}`);
    }
  }

  onDidChangeTrust(listener: (classification: WorkspaceClassification) => void): {
    dispose(): void;
  } {
    this.#listeners.add(listener);
    return {
      dispose: () => {
        this.#listeners.delete(listener);
      },
    };
  }

  dispose(): void {
    this.#subscription.dispose();
    this.#listeners.clear();
  }
}
