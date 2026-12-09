import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

export type Vs3PresentationMode = "sidebar" | "settings" | "panel";

interface Vs3CodeBridgeApi {
  readonly presentationMode?: Vs3PresentationMode;
  readonly openSettings?: (section?: string) => void;
  readonly openUsage?: () => void;
  readonly openSplit?: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}

function getBridge(): Vs3CodeBridgeApi | undefined {
  if (!import.meta.env.VS3CODE_WEBVIEW || typeof window === "undefined") {
    return undefined;
  }
  return (window as unknown as { readonly __vs3CodeBridge?: Vs3CodeBridgeApi }).__vs3CodeBridge;
}

export function vs3PresentationMode(): Vs3PresentationMode | null {
  return getBridge()?.presentationMode ?? null;
}

export function vs3OpenSettings(section?: string): void {
  getBridge()?.openSettings?.(section);
}

export function vs3OpenUsage(): void {
  getBridge()?.openUsage?.();
}

export function vs3OpenSplit(environmentId: EnvironmentId, threadId: ThreadId): void {
  getBridge()?.openSplit?.(environmentId, threadId);
}
