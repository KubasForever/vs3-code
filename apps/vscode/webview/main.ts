import type {
  AuthSessionState,
  ExecutionEnvironmentDescriptor,
  ThreadId,
} from "@t3tools/contracts";
import type { PanelMessage } from "../src/webview/protocol.ts";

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
  if (message.type === "navigate") {
    window.location.hash = message.route;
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
const route = bootstrap.route || vscode.getState()?.route || "/";
history.replaceState(null, "", "#" + route);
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
  if (request.method === "GET" && target.origin === transportOrigin.origin) {
    switch (target.pathname) {
      case "/.well-known/t3/environment":
        return Response.json(bootstrap.descriptor);
      case "/api/auth/session":
        return Response.json(bootstrap.session);
    }
  }
  return new Response(null, { status: 501 });
};
window.WebSocket = PanelSocket as unknown as typeof WebSocket;

const { router, startup } = await import("../../web/src/main.tsx");
const { useComposerDraftStore } = await import("../../web/src/composerDraftStore.ts");
const { formatReviewCommentFence } = await import("../../web/src/reviewCommentContext.ts");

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

(
  window as unknown as {
    __vs3CodeBridge?: {
      openFile: (path: string, line?: number, column?: number) => void;
      openDiff: (
        threadId: ThreadId,
        checkpointId: string,
        path: string,
        mode?: "checkpoint-change" | "checkpoint-to-working-tree",
      ) => void;
      openTerminal: (threadId: ThreadId, terminalId?: string) => void;
    };
  }
).__vs3CodeBridge = {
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
};

window.addEventListener("message", (event: MessageEvent) => {
  if (!event.isTrusted || event.origin !== location.origin) return;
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
        text: item.text,
        diff: formatReviewCommentFence("", item.text),
      });
    } else {
      store.addReviewComment(threadRef, {
        id,
        sectionId: "vscode-file",
        sectionTitle: `${item.relativePath}${dirtyTag}`,
        filePath: item.relativePath,
        startIndex: 1,
        endIndex: 1,
        rangeLabel: item.isDirty ? "unsaved buffer" : "file",
        text: `Context file: ${item.relativePath}${dirtyTag}`,
        diff: `@${item.relativePath}`,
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
