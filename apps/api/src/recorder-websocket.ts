import type { Server } from "node:http";

import type { RecorderScope, RecorderSessionManager } from "@flits/recorder";
import { WebSocket, WebSocketServer } from "ws";

const eventPath =
  /^\/api\/v1\/organizations\/([^/]+)\/projects\/([^/]+)\/applications\/([^/]+)\/recorder-sessions\/([^/]+)\/events$/;

export function attachRecorderWebSocketServer(
  server: Server,
  sessions: RecorderSessionManager,
  logger: { warn(data: Record<string, unknown>, message: string): void },
) {
  const sockets = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    const match = eventPath.exec(path);
    if (!match) {
      socket.destroy();
      return;
    }
    const [, organizationId, projectId, applicationId, sessionId] = match;
    if (!organizationId || !projectId || !applicationId || !sessionId) {
      socket.destroy();
      return;
    }
    const scope: RecorderScope = { organizationId, projectId, applicationId };
    if (!sessions.get(scope, sessionId)) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }

    sockets.handleUpgrade(request, socket, head, (websocket) =>
      connectRecorderSocket(websocket, scope, sessionId, sessions, logger),
    );
  });

  return sockets;
}

function connectRecorderSocket(
  socket: WebSocket,
  _scope: RecorderScope,
  sessionId: string,
  sessions: RecorderSessionManager,
  logger: { warn(data: Record<string, unknown>, message: string): void },
) {
  for (const event of sessions.events(sessionId)) socket.send(JSON.stringify(event));
  const unsubscribe = sessions.subscribe(sessionId, (event) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(event));
  });
  socket.once("close", unsubscribe);
  socket.once("error", (error) => {
    logger.warn(
      { error, event: "recorder.websocket.error", session_id: sessionId },
      "Recorder event socket failed",
    );
    unsubscribe();
  });
}
