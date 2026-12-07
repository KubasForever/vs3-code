import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import WebSocket from "ws";

export const layerNodeWebSocketConstructor: Layer.Layer<Socket.WebSocketConstructor> =
  Layer.succeed(Socket.WebSocketConstructor, (url, options) => {
    const protocols =
      typeof options === "string" || Array.isArray(options) ? options : options?.protocols;
    const headers =
      typeof options === "object" && options !== null && !Array.isArray(options)
        ? options.headers
        : undefined;

    const ws = new WebSocket(url, protocols, headers ? { headers: { ...headers } } : undefined);

    // Prevent Node unhandled 'error' event if Effect closes a connecting socket after removing listeners.
    ws.on("error", () => undefined);

    return ws as unknown as Socket.WebSocketLike;
  });
