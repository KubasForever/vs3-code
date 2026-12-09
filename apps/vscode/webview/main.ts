import type {
  AuthSessionState,
  ExecutionEnvironmentDescriptor,
  ThreadId,
} from "@t3tools/contracts";
import type { PanelMessage, PresentationMode } from "../src/webview/protocol.ts";
import "./sidebar.css";

interface AttachedContextItem {
  readonly kind: "file" | "selection";
  readonly path: string;
  readonly relativePath: string;
  readonly environmentId?: ExecutionEnvironmentDescriptor["environmentId"];
  readonly threadId?: ThreadId;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly text?: string;
  readonly isDirty?: boolean;
  readonly documentVersion?: number;
}

declare function acquireVsCodeApi(): {
  postMessage(message: PanelMessage): void;
  getState(): { readonly route?: string; readonly pinned?: boolean } | undefined;
  setState(state: { readonly route: string; readonly pinned: boolean }): void;
};

type Initialization = {
  readonly type: "initialize";
  readonly descriptor: ExecutionEnvironmentDescriptor;
  readonly session: AuthSessionState;
  readonly route: string;
  readonly pinned: boolean;
  readonly presentationMode?: PresentationMode;
};

const vscode = acquireVsCodeApi();
const postToHost = vscode.postMessage;
const transportOrigin = new URL(import.meta.env.VS3CODE_BRIDGE_ORIGIN);
const initialized = new Promise<Initialization>((resolve) => {
  function receive(event: MessageEvent<Initialization>) {
    if (!event.isTrusted || event.origin !== location.origin || event.data.type !== "initialize")
      return;
    window.removeEventListener("message", receive);
    resolve(event.data);
  }
  window.addEventListener("message", receive);
});
const sockets = new Map<number, PanelSocket>();
let nextSocketId = 0;
let nextAssetRequestId = 0;
const pendingAssetRequests = new Map<
  string,
  (res: { status: number; contentType: string | null; bodyBase64: string }) => void
>();
const assetBlobCache = new Map<string, string>();

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  if (!base64) return new Uint8Array(0);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function sendAssetHttpRequest(input: {
  method: "GET" | "HEAD" | "POST";
  path: string;
  contentType?: string;
  bodyBase64?: string;
}): Promise<{ status: number; contentType: string | null; bodyBase64: string }> {
  const requestId = `asset-${++nextAssetRequestId}`;
  return new Promise((resolve) => {
    pendingAssetRequests.set(requestId, resolve);
    postToHost({
      type: "assetHttpRequest",
      requestId,
      method: input.method,
      path: input.path,
      ...(input.contentType ? { contentType: input.contentType } : {}),
      ...(input.bodyBase64 ? { bodyBase64: input.bodyBase64 } : {}),
    });
  });
}

class PanelSocket extends EventTarget {
  readonly id = ++nextSocketId;
  readyState = WebSocket.CONNECTING;
  binaryType: BinaryType = "arraybuffer";
  readonly url: string;

  constructor(url: string | URL) {
    super();
    const target = new URL(url);
    this.url = target.href;
    if (
      target.host !== transportOrigin.host ||
      target.protocol !== "wss:" ||
      target.pathname !== "/ws" ||
      target.username ||
      target.password ||
      target.hash
    ) {
      throw new DOMException("Unsupported VS3 Code connection", "SecurityError");
    }
    sockets.set(this.id, this);
    postToHost({ type: "open", id: this.id });
  }

  send(data: string | Uint8Array) {
    if (this.readyState !== WebSocket.OPEN) throw new DOMException("Socket is closed");
    postToHost({
      type: "frame",
      id: this.id,
      data: typeof data === "string" ? data : new TextDecoder().decode(data),
    });
  }

  close() {
    if (!sockets.has(this.id)) return;
    postToHost({ type: "close", id: this.id });
    this.closed();
  }

  closed() {
    sockets.delete(this.id);
    this.readyState = WebSocket.CLOSED;
    this.dispatchEvent(new CloseEvent("close", { code: 1001 }));
  }
}

Object.assign(PanelSocket, WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 });

window.addEventListener("message", (event: MessageEvent) => {
  if (!event.isTrusted || event.origin !== location.origin) return;
  const message = event.data;
  if (message.type === "assetHttpResponse" && typeof message.requestId === "string") {
    const resolve = pendingAssetRequests.get(message.requestId);
    if (resolve) {
      pendingAssetRequests.delete(message.requestId);
      resolve({
        status: message.status,
        contentType: message.contentType ?? null,
        bodyBase64: message.bodyBase64 ?? "",
      });
    }
    return;
  }
  if (message.type === "navigate") {
    window.location.hash = message.route;
    return;
  }
  if (message.type === "vs3Action") {
    switch (message.action) {
      case "history":
        document.querySelector<HTMLElement>('[data-vs3-action="history"]')?.click();
        return;
      case "search":
        document.querySelector<HTMLElement>('[data-vs3-action="search"]')?.click();
        return;
      case "model-picker":
        document
          .querySelector<HTMLElement>(
            '[data-chat-composer-overlay] [data-chat-provider-model-picker="true"]',
          )
          ?.click();
        return;
      case "focus-composer":
        document
          .querySelector<HTMLElement>(
            '[data-chat-composer-overlay] [contenteditable="true"], [data-chat-composer-overlay] textarea',
          )
          ?.focus();
        return;
    }
    return;
  }
  const socket = sockets.get(message.id);
  if (!socket) return;
  if (message.type === "opened") {
    socket.readyState = WebSocket.OPEN;
    socket.dispatchEvent(new Event("open"));
  } else if (message.type === "frame" && typeof message.data === "string") {
    socket.dispatchEvent(new MessageEvent("message", { data: message.data }));
  } else if (message.type === "closed") {
    socket.closed();
  }
});

window.addEventListener(
  "click",
  (event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    if (!(link instanceof HTMLAnchorElement)) return;
    const target = new URL(link.href);
    if (
      target.protocol === location.protocol &&
      target.host === location.host &&
      target.hash.startsWith("#/")
    )
      return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (target.protocol === "http:" || target.protocol === "https:") {
      postToHost({ type: "externalLink", url: target.href });
    }
  },
  true,
);

postToHost({ type: "ready" });
const bootstrap = await initialized;
const presentationMode: PresentationMode = bootstrap.presentationMode ?? "panel";
document.documentElement.dataset.vs3Presentation = presentationMode;

if (presentationMode === "sidebar") {
  let focused = false;
  const reportFocus = (next = document.hasFocus()) => {
    if (focused === next) return;
    focused = next;
    postToHost({ type: "sidebarFocus", focused });
  };
  window.addEventListener("focus", () => reportFocus());
  window.addEventListener("blur", () => reportFocus(false));
  document.addEventListener("focusin", () => reportFocus());
  reportFocus();
}

function syncVsCodeTheme() {
  const cls = document.body.classList;
  const isLight = cls.contains("vscode-light") || cls.contains("vscode-high-contrast-light");
  const isHc = cls.contains("vscode-high-contrast") || cls.contains("vscode-high-contrast-light");
  const mode = isLight ? "light" : "dark";
  try {
    window.localStorage.setItem("t3code:theme", mode);
    window.localStorage.setItem("t3code:theme-appearance-mode", mode);
    window.localStorage.setItem("t3code:theme-follow-system", "false");
    window.localStorage.removeItem("t3code:theme-halves");
  } catch {
    // Ignore restricted storage contexts.
  }
  document.documentElement.classList.toggle("dark", !isLight);
  document.documentElement.classList.toggle("light", isLight);
  document.documentElement.classList.toggle("vs3-hc", isHc);
  try {
    window.dispatchEvent(new StorageEvent("storage", { key: "t3code:theme" }));
  } catch {
    // Ignore environments where StorageEvent construction is restricted.
  }
}
syncVsCodeTheme();
new MutationObserver(syncVsCodeTheme).observe(document.body, {
  attributes: true,
  attributeFilter: ["class"],
});

const route = bootstrap.route || vscode.getState()?.route || "/";
history.replaceState(null, "", "#" + route);

interface OrchestrationSnapshotState {
  readonly mode: "single" | "orchestrator";
  readonly policy: "quality_first" | "balanced" | "quota_saver" | "manual";
  readonly workflows: ReadonlyArray<unknown>;
  readonly lastError?: string | null | undefined;
}

let orchestrationState: OrchestrationSnapshotState = {
  mode: "single",
  policy: "balanced",
  workflows: [],
};
const orchestrationListeners = new Set<(snapshot: OrchestrationSnapshotState) => void>();
const notifyOrchestration = () => {
  for (const listener of orchestrationListeners) {
    listener(orchestrationState);
  }
};

(
  window as unknown as {
    __vs3CodeBridge?: {
      presentationMode: PresentationMode;
      openSettings: (section?: string) => void;
      openUsage: () => void;
      openSplit: (
        environmentId: ExecutionEnvironmentDescriptor["environmentId"],
        threadId: ThreadId,
      ) => void;
      openFile: (path: string, line?: number, column?: number) => void;
      openDiff: (
        threadId: ThreadId,
        checkpointId: string,
        path: string,
        mode?: "checkpoint-change" | "checkpoint-to-working-tree",
      ) => void;
      openTerminal: (threadId: ThreadId, terminalId?: string) => void;
      getOrchestrationSnapshot: () => OrchestrationSnapshotState;
      subscribeOrchestration: (
        listener: (snapshot: OrchestrationSnapshotState) => void,
      ) => () => void;
      setOrchestrationMode: (
        mode: "single" | "orchestrator",
        policy?: "quality_first" | "balanced" | "quota_saver" | "manual",
      ) => void;
      createOrchestrationPlan: (input: {
        readonly task: string;
        readonly policy?: "quality_first" | "balanced" | "quota_saver" | "manual" | undefined;
        readonly permissionPolicy?: "read" | "write" | undefined;
        readonly verificationCommand?: string | undefined;
      }) => void;
      approveOrchestrationPlan: (workflowId: string) => void;
      pauseOrchestrationPlan: (workflowId: string) => void;
      resumeOrchestrationPlan: (workflowId: string) => void;
      cancelOrchestrationPlan: (workflowId: string) => void;
      updateOrchestrationPlan: (workflowId: string, patch: unknown) => void;
      updateOrchestrationPreferences: (preferences: unknown) => void;
    };
  }
).__vs3CodeBridge = {
  presentationMode,
  openSettings(section) {
    postToHost({
      type: "openSettings",
      ...(section ? { section } : {}),
    });
  },
  openUsage() {
    postToHost({ type: "openUsage" });
  },
  openFolder() {
    postToHost({ type: "openFolder" });
  },
  openSplit(environmentId, threadId) {
    postToHost({
      type: "openSplit",
      environmentId,
      threadId,
    });
  },
  openFile(path, line, column) {
    const target = currentThreadTarget();
    postToHost({
      type: "openFile",
      path,
      ...(target ? { threadId: target.threadId } : {}),
      ...(line !== undefined ? { line } : {}),
      ...(column !== undefined ? { column } : {}),
    });
  },
  openDiff(threadId, checkpointId, path, mode) {
    postToHost({
      type: "openDiff",
      threadId,
      checkpointId: checkpointId as Extract<PanelMessage, { type: "openDiff" }>["checkpointId"],
      path,
      ...(mode ? { mode } : {}),
    });
  },
  openTerminal(threadId, terminalId) {
    postToHost({
      type: "openTerminal",
      threadId,
      ...(terminalId ? { terminalId } : {}),
    });
  },
  getOrchestrationSnapshot() {
    return orchestrationState;
  },
  subscribeOrchestration(listener) {
    orchestrationListeners.add(listener);
    postToHost({ type: "orchestrationGetState" });
    return () => {
      orchestrationListeners.delete(listener);
    };
  },
  setOrchestrationMode(mode, policy) {
    postToHost({
      type: "orchestrationSetMode",
      mode,
      ...(policy ? { policy } : {}),
    });
  },
  setOrchestrationActiveThread(threadId) {
    postToHost({
      type: "orchestrationSetActiveThread",
      threadId,
    });
  },
  createOrchestrationPlan(input) {
    postToHost({
      type: "orchestrationCreatePlan",
      task: input.task,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.policy ? { policy: input.policy } : {}),
      ...(input.permissionPolicy ? { permissionPolicy: input.permissionPolicy } : {}),
      ...(input.verificationCommand ? { verificationCommand: input.verificationCommand } : {}),
    });
  },
  approveOrchestrationPlan(workflowId) {
    postToHost({ type: "orchestrationApproveAndRun", workflowId });
  },
  pauseOrchestrationPlan(workflowId) {
    postToHost({ type: "orchestrationPause", workflowId });
  },
  resumeOrchestrationPlan(workflowId) {
    postToHost({ type: "orchestrationResume", workflowId });
  },
  cancelOrchestrationPlan(workflowId) {
    postToHost({ type: "orchestrationCancel", workflowId });
  },
  updateOrchestrationPlan(workflowId, patch) {
    postToHost({ type: "orchestrationUpdatePlan", workflowId, patch });
  },
  updateOrchestrationPreferences(preferences) {
    postToHost({ type: "orchestrationUpdatePreferences", preferences });
  },
};
function reportRoute() {
  const path = location.hash.slice(1);
  vscode.setState({ route: path, pinned: bootstrap.pinned });
  const [, environmentId, threadId, extra] = path.split("/");
  if (!extra && environmentId && threadId) {
    postToHost({
      type: "selected",
      environmentId: decodeURIComponent(
        environmentId,
      ) as ExecutionEnvironmentDescriptor["environmentId"],
      threadId: decodeURIComponent(threadId) as Extract<
        PanelMessage,
        { type: "selected" }
      >["threadId"],
    });
  }
}

window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const target = new URL(request.url);
  if (target.origin === transportOrigin.origin) {
    if (request.method === "GET") {
      switch (target.pathname) {
        case "/.well-known/t3/environment":
          return Response.json(bootstrap.descriptor);
        case "/api/auth/session":
          return Response.json(bootstrap.session);
      }
    }
    if (
      (request.method === "GET" || request.method === "HEAD") &&
      (target.pathname.startsWith("/attachments/") ||
        target.pathname.startsWith("/api/attachments/") ||
        target.pathname.startsWith("/api/assets/"))
    ) {
      const res = await sendAssetHttpRequest({
        method: request.method,
        path: `${target.pathname}${target.search}`,
      });
      return new Response(request.method === "HEAD" ? null : base64ToBytes(res.bodyBase64), {
        status: res.status,
        headers: res.contentType ? { "Content-Type": res.contentType } : undefined,
      });
    }
  }
  return new Response(null, { status: 501 });
};

const NativeXMLHttpRequest = window.XMLHttpRequest;
class PanelXMLHttpRequest extends EventTarget {
  #method = "GET";
  #url = "";
  #headers: Record<string, string> = {};
  #native: XMLHttpRequest | null = null;
  status = 0;
  readyState = 0;
  responseText = "";
  timeout = 0;
  readonly upload = new EventTarget();

  open(method: string, url: string, async = true) {
    this.#method = method.toUpperCase();
    this.#url = url;
    try {
      const target = new URL(url, location.href);
      if (
        target.origin === transportOrigin.origin &&
        this.#method === "POST" &&
        target.pathname.startsWith("/api/attachments/upload/")
      ) {
        this.readyState = 1;
        return;
      }
    } catch {
      // Fallback to native XHR
    }
    this.#native = new NativeXMLHttpRequest();
    this.#native.open(method, url, async);
  }

  setRequestHeader(name: string, value: string) {
    if (this.#native) {
      this.#native.setRequestHeader(name, value);
    } else {
      this.#headers[name.toLowerCase()] = value;
    }
  }

  abort() {
    if (this.#native) {
      this.#native.abort();
    } else {
      this.dispatchEvent(new ProgressEvent("abort"));
    }
  }

  send(body?: Document | XMLHttpRequestBodyInit | null) {
    if (this.#native) {
      this.#native.timeout = this.timeout;
      this.#native.onload = () => {
        this.status = this.#native!.status;
        this.readyState = this.#native!.readyState;
        this.responseText = this.#native!.responseText;
        this.dispatchEvent(new ProgressEvent("load"));
      };
      this.#native.onerror = () => this.dispatchEvent(new ProgressEvent("error"));
      this.#native.ontimeout = () => this.dispatchEvent(new ProgressEvent("timeout"));
      this.#native.onabort = () => this.dispatchEvent(new ProgressEvent("abort"));
      this.#native.send(body);
      return;
    }
    const target = new URL(this.#url, location.href);
    void (async () => {
      try {
        let bytes: Uint8Array;
        if (body instanceof Blob) {
          bytes = new Uint8Array(await body.arrayBuffer());
        } else if (body instanceof ArrayBuffer) {
          bytes = new Uint8Array(body);
        } else if (ArrayBuffer.isView(body)) {
          bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        } else if (typeof body === "string") {
          bytes = new TextEncoder().encode(body);
        } else {
          bytes = new Uint8Array(0);
        }
        const res = await sendAssetHttpRequest({
          method: "POST",
          path: `${target.pathname}${target.search}`,
          ...(this.#headers["content-type"] ? { contentType: this.#headers["content-type"] } : {}),
          bodyBase64: bytesToBase64(bytes),
        });
        this.status = res.status;
        this.readyState = 4;
        this.dispatchEvent(new ProgressEvent("load"));
      } catch {
        this.dispatchEvent(new ProgressEvent("error"));
      }
    })();
  }
}
window.XMLHttpRequest = PanelXMLHttpRequest as unknown as typeof XMLHttpRequest;

const originalWriteText = navigator.clipboard?.writeText?.bind(navigator.clipboard);
if (navigator.clipboard) {
  Object.defineProperty(navigator.clipboard, "writeText", {
    configurable: true,
    value: async (text: string) => {
      try {
        if (originalWriteText) {
          await originalWriteText(text);
          return;
        }
      } catch {
        // Fallback to host clipboard when webview document lacks focus/permission.
      }
      postToHost({ type: "copyText", text });
    },
  });
}

function rewriteAttachmentImage(img: HTMLImageElement) {
  const raw = img.getAttribute("src");
  if (!raw || raw.startsWith("blob:") || raw.startsWith("data:")) return;
  let target: URL;
  try {
    target = new URL(raw, location.href);
  } catch {
    return;
  }
  if (
    target.origin !== transportOrigin.origin ||
    (!target.pathname.startsWith("/attachments/") &&
      !target.pathname.startsWith("/api/attachments/") &&
      !target.pathname.startsWith("/api/assets/"))
  ) {
    return;
  }
  const cacheKey = `${target.pathname}${target.search}`;
  const cached = assetBlobCache.get(cacheKey);
  if (cached) {
    if (img.src !== cached) img.src = cached;
    return;
  }
  void sendAssetHttpRequest({ method: "GET", path: cacheKey }).then((res) => {
    if (res.status < 200 || res.status >= 300 || !res.bodyBase64) return;
    const blob = new Blob([base64ToBytes(res.bodyBase64)], {
      type: res.contentType ?? "application/octet-stream",
    });
    const blobUrl = URL.createObjectURL(blob);
    assetBlobCache.set(cacheKey, blobUrl);
    img.src = blobUrl;
  });
}

new MutationObserver((mutations) => {
  for (const mutation of mutations) {
    if (mutation.type === "attributes" && mutation.target instanceof HTMLImageElement) {
      rewriteAttachmentImage(mutation.target);
    }
    for (const node of mutation.addedNodes) {
      if (node instanceof HTMLImageElement) {
        rewriteAttachmentImage(node);
      } else if (node instanceof Element) {
        for (const img of node.querySelectorAll("img")) {
          rewriteAttachmentImage(img);
        }
      }
    }
  }
}).observe(document.documentElement, {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["src"],
});
window.WebSocket = PanelSocket as unknown as typeof WebSocket;

const { router, startup } = await import("../../web/src/main.tsx");
const { useComposerDraftStore } = await import("../../web/src/composerDraftStore.ts");

function currentThreadTarget() {
  const path = location.hash.slice(1);
  const [, environmentId, threadId] = path.split("/");
  if (environmentId && threadId) {
    return {
      environmentId: decodeURIComponent(
        environmentId,
      ) as ExecutionEnvironmentDescriptor["environmentId"],
      threadId: decodeURIComponent(threadId) as ThreadId,
    };
  }
  return null;
}

window.addEventListener("message", (event: MessageEvent) => {
  if (!event.isTrusted || event.origin !== location.origin) return;
  const raw = event.data as
    | {
        readonly type?: string;
        readonly snapshot?: OrchestrationSnapshotState;
        readonly message?: string;
      }
    | undefined;
  if (raw?.type === "orchestrationState" && raw.snapshot) {
    orchestrationState = { ...raw.snapshot, lastError: null };
    notifyOrchestration();
    return;
  }
  if (raw?.type === "orchestrationError" && raw.message) {
    orchestrationState = { ...orchestrationState, lastError: raw.message };
    notifyOrchestration();
    return;
  }
  const message = event.data as
    | {
        readonly type?: string;
        readonly items?: ReadonlyArray<AttachedContextItem>;
        readonly focusComposer?: boolean;
      }
    | undefined;
  if (!message || message.type !== "attachContext" || !Array.isArray(message.items)) return;
  const target = currentThreadTarget();
  const threadRef = target ?? {
    environmentId: bootstrap.descriptor.environmentId,
    threadId: (message.items[0]?.threadId ?? "draft") as ThreadId,
  };
  const store = useComposerDraftStore.getState();
  for (const item of message.items) {
    const id = `vscode-${item.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const dirtyTag = item.isDirty ? ` (unsaved v${item.documentVersion ?? 0})` : "";
    if (item.kind === "selection" && item.text !== undefined) {
      const startLine = item.startLine ?? 1;
      const endLine = item.endLine ?? startLine;
      store.addReviewComment(threadRef, {
        id,
        sectionId: "vscode-selection",
        sectionTitle: `${item.relativePath}${dirtyTag}`,
        filePath: item.relativePath,
        startIndex: startLine,
        endIndex: endLine,
        rangeLabel: `L${startLine}-L${endLine}`,
        text: "",
        diff: item.text,
        fenceLanguage: "snippet",
      });
    } else {
      const hasUnsavedText = Boolean(item.isDirty && item.text !== undefined);
      store.addReviewComment(threadRef, {
        id,
        sectionId: "vscode-file",
        sectionTitle: `${item.relativePath}${dirtyTag}`,
        filePath: item.relativePath,
        startIndex: 1,
        endIndex: hasUnsavedText ? item.text!.split("\n").length : 1,
        rangeLabel: item.isDirty ? "unsaved buffer" : "file",
        text: "",
        diff: hasUnsavedText ? item.text! : `@${item.relativePath}`,
        fenceLanguage: hasUnsavedText ? "text" : "path",
      });
    }
  }
  if (message.focusComposer) {
    const editor = document.querySelector<HTMLElement>('[contenteditable="true"]');
    editor?.focus();
  }
});

router.subscribe("onResolved", reportRoute);
await startup;
reportRoute();
