import type { AuthSessionState, ExecutionEnvironmentDescriptor } from "@t3tools/contracts";
import type { PanelMessage } from "../src/webview/protocol.ts";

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
router.subscribe("onResolved", reportRoute);
await startup;
reportRoute();
