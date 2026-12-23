import type { Server } from "node:http";

import { recorderLiveInputSchema, type RecorderLiveServerMessage } from "@autrilo/contracts";
import type { RecorderScope, RecorderSessionManager } from "@autrilo/recorder";
import type { SecurityService } from "@autrilo/security";
import { WebSocket, WebSocketServer } from "ws";

const eventPath =
  /^\/api\/v1\/organizations\/([^/]+)\/projects\/([^/]+)\/applications\/([^/]+)\/recorder-sessions\/([^/]+)\/events$/;
const livePath =
  /^\/api\/v1\/organizations\/([^/]+)\/projects\/([^/]+)\/applications\/([^/]+)\/recorder-sessions\/([^/]+)\/live$/;

interface RecorderSocketLogger {
  warn(data: Record<string, unknown>, message: string): void;
  info?(data: Record<string, unknown>, message: string): void;
  debug?(data: Record<string, unknown>, message: string): void;
}

export function attachRecorderWebSocketServer(
  server: Server,
  sessions: RecorderSessionManager,
  logger: RecorderSocketLogger,
  security?: SecurityService,
) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on(
    "upgrade",
    (request, socket, head) =>
      void (async () => {
        const path = new URL(request.url ?? "/", "http://localhost").pathname;
        const kind = eventPath.test(path) ? "events" : livePath.test(path) ? "live" : null;
        const match =
          kind === "events" ? eventPath.exec(path) : kind === "live" ? livePath.exec(path) : null;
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
        if (security) {
          try {
            const origin = request.headers.origin;
            const host = request.headers.host;
            if (!origin || !host || new URL(origin).host !== host)
              throw new Error("Origin mismatch");
            const principal = await security.authenticate(
              rawCookie(request.headers.cookie, "autrilo_session"),
            );
            await security.authorize(
              principal,
              organizationId,
              projectId,
              kind === "live" ? "automation:edit" : "project:view",
            );
          } catch (error) {
            logger.warn(
              {
                error,
                event: "recorder.websocket.rejected",
                kind,
                origin: request.headers.origin,
                host: request.headers.host,
                session_id: sessionId,
              },
              "Recorder websocket authorization rejected",
            );
            socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
            socket.destroy();
            return;
          }
        }
        if (!sessions.get(scope, sessionId)) {
          socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
          socket.destroy();
          return;
        }

        sockets.handleUpgrade(request, socket, head, (websocket) => {
          if (kind === "live") {
            void connectLiveSocket(websocket, scope, sessionId, sessions, logger);
          } else {
            connectEventSocket(websocket, sessionId, sessions, logger);
          }
        });
      })(),
  );

  return sockets;
}

function rawCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const item of header.split(";")) {
    const separator = item.indexOf("=");
    if (separator >= 0 && item.slice(0, separator).trim() === name) {
      return decodeURIComponent(item.slice(separator + 1).trim());
    }
  }
  return undefined;
}

function connectEventSocket(
  socket: WebSocket,
  sessionId: string,
  sessions: RecorderSessionManager,
  logger: RecorderSocketLogger,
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

async function connectLiveSocket(
  socket: WebSocket,
  scope: RecorderScope,
  sessionId: string,
  sessions: RecorderSessionManager,
  logger: RecorderSocketLogger,
) {
  const session = sessions.get(scope, sessionId);
  if (!session) {
    socket.close(1008, "Recorder session not found");
    return;
  }
  let sentFrames = 0;
  let droppedFrames = 0;
  let inputCount = 0;
  let inspectedElements = 0;
  let inputWindowStartedAt = Date.now();
  let inputWindowCount = 0;
  let inputQueue = Promise.resolve();
  const send = (message: RecorderLiveServerMessage) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  };
  send({
    type: "ready",
    viewport: session.viewport,
    currentUrl: session.currentUrl ?? "about:blank",
  });

  try {
    const unsubscribe = await sessions.subscribeLiveView(
      scope,
      sessionId,
      (frame) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (socket.bufferedAmount > 2 * 1024 * 1024) {
          droppedFrames += 1;
          return;
        }
        sentFrames += 1;
        send({ type: "frame", ...frame });
      },
      (element) => {
        inspectedElements += 1;
        send({ type: "element", ...element });
      },
    );
    if (!unsubscribe) {
      socket.close(1008, "Recorder session not found");
      return;
    }

    logger.info?.(
      { event: "recorder.live.connected", session_id: sessionId },
      "Recorder live view connected",
    );
    socket.on("message", (raw, isBinary) => {
      if (isBinary) {
        send({ type: "error", code: "INVALID_INPUT", message: "Binary input is not supported" });
        return;
      }
      const now = Date.now();
      if (now - inputWindowStartedAt >= 1_000) {
        inputWindowStartedAt = now;
        inputWindowCount = 0;
      }
      inputWindowCount += 1;
      if (inputWindowCount > 240) {
        socket.close(1008, "Input rate exceeded");
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(raw.toString());
      } catch {
        send({ type: "error", code: "INVALID_INPUT", message: "Input must be valid JSON" });
        return;
      }
      const parsed = recorderLiveInputSchema.safeParse(payload);
      if (!parsed.success) {
        send({ type: "error", code: "INVALID_INPUT", message: "Input validation failed" });
        return;
      }
      inputCount += 1;
      inputQueue = inputQueue
        .then(() => sessions.dispatchInput(scope, sessionId, parsed.data))
        .then(() => undefined)
        .catch((error: unknown) => {
          logger.warn(
            { error, event: "recorder.live.input_failed", session_id: sessionId },
            "Recorder live input failed",
          );
          send({ type: "error", code: "INPUT_FAILED", message: "Browser input failed" });
        });
    });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      void unsubscribe();
      logger.info?.(
        {
          event: "recorder.live.disconnected",
          session_id: sessionId,
          sent_frames: sentFrames,
          dropped_frames: droppedFrames,
          input_count: inputCount,
          inspected_elements: inspectedElements,
        },
        "Recorder live view disconnected",
      );
    };
    socket.once("close", cleanup);
    socket.once("error", (error) => {
      logger.warn(
        { error, event: "recorder.live.websocket_error", session_id: sessionId },
        "Recorder live socket failed",
      );
      cleanup();
    });
  } catch (error) {
    logger.warn(
      { error, event: "recorder.live.connection_failed", session_id: sessionId },
      "Recorder live view connection failed",
    );
    send({ type: "error", code: "CONNECTION_FAILED", message: "Live view unavailable" });
    socket.close(1011, "Live view unavailable");
  }
}
