import type { Server } from "node:http";
import type { Socket } from "node:net";
import { getLogger } from "./logger.js";

interface GracefulShutdownOptions {
  server: Server;
  timeoutMs?: number;
  onShutdown?: () => Promise<void>;
}

interface ShutdownState {
  isShuttingDown: boolean;
  connections: Set<ServerConnection>;
  forceExitTimeout: ReturnType<typeof setTimeout> | null;
}

interface ServerConnection {
  socket: Socket;
  req: unknown;
}

const GRACEFUL_SHUTDOWN_TIMEOUT = 30000;

const state: ShutdownState = {
  isShuttingDown: false,
  connections: new Set(),
  forceExitTimeout: null,
};

const exitProcess = (code: number, reason: string): void => {
  const logger = getLogger();
  logger.info(`Exiting process with code ${code}`, { reason });
  process.exit(code);
};

const forceShutdown = (reason: string): void => {
  const logger = getLogger();
  logger.error(`Force shutdown triggered`, { reason });
  exitProcess(1, "force_shutdown");
};

const closeConnections = (): void => {
  const logger = getLogger();
  logger.info(`Closing ${state.connections.size} active connections`);

  state.connections.forEach((connection) => {
    try {
      (connection.socket as { destroy(): void }).destroy();
    } catch (error) {
      logger.debug("Error destroying connection", {
        error: (error as Error).message,
      });
    }
  });

  state.connections.clear();
};

const performGracefulShutdown = async (
  options: GracefulShutdownOptions,
  signal: string,
): Promise<void> => {
  const logger = getLogger();
  const { server, timeoutMs = GRACEFUL_SHUTDOWN_TIMEOUT, onShutdown } = options;

  if (state.isShuttingDown) {
    logger.warn("Shutdown already in progress, ignoring signal", { signal });
    return;
  }

  state.isShuttingDown = true;
  logger.info(`Graceful shutdown initiated`, { signal, timeoutMs });

  state.forceExitTimeout = setTimeout(() => {
    forceShutdown("timeout_exceeded");
  }, timeoutMs);

  try {
    server.close((error) => {
      if (error) {
        logger.error("Error closing server", {
          error: (error as Error).message,
        });
      } else {
        logger.info("Server closed successfully");
      }
    });

    if (state.connections.size > 0) {
      logger.info(`Waiting for ${state.connections.size} connections to close`);

      const checkInterval = setInterval(() => {
        if (state.connections.size === 0) {
          clearInterval(checkInterval);
        }
      }, 100);

      const maxWaitTime = Math.min(timeoutMs - 5000, 10000);
      await new Promise((resolve) => setTimeout(resolve, maxWaitTime));

      clearInterval(checkInterval);

      if (state.connections.size > 0) {
        logger.warn(
          `Force closing remaining ${state.connections.size} connections`,
        );
        closeConnections();
      }
    }

    if (onShutdown) {
      logger.info("Executing custom shutdown handler");
      try {
        await onShutdown();
        logger.info("Custom shutdown handler completed");
      } catch (error) {
        logger.error("Error in custom shutdown handler", {
          error: (error as Error).message,
        });
      }
    }

    if (state.forceExitTimeout) {
      clearTimeout(state.forceExitTimeout);
      state.forceExitTimeout = null;
    }

    logger.info("Graceful shutdown completed");
    exitProcess(0, signal);
  } catch (error) {
    logger.error("Error during graceful shutdown", {
      error: (error as Error).message,
    });
    forceShutdown("shutdown_error");
  }
};

const trackConnection = (socket: Socket, req: unknown): void => {
  const logger = getLogger();
  if (state.isShuttingDown) {
    (socket as { destroy(): void }).destroy();
    return;
  }

  const connection: ServerConnection = { socket, req };
  state.connections.add(connection);

  socket.on("close", () => {
    state.connections.delete(connection);
  });
};

export const setupGracefulShutdown = (
  options: GracefulShutdownOptions,
): void => {
  const logger = getLogger();
  const { server } = options;

  server.on("connection", (socket) => {
    trackConnection(socket, null);
  });

  const handleSignal = (signal: string) => {
    return () => {
      performGracefulShutdown(options, signal);
    };
  };

  process.on("SIGTERM", handleSignal("SIGTERM"));
  process.on("SIGINT", handleSignal("SIGINT"));

  process.on("uncaughtException", (error) => {
    logger.error("Uncaught exception", {
      error: error.message,
      stack: error.stack,
    });
    performGracefulShutdown(options, "uncaughtException");
  });

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled rejection", { reason: String(reason) });
  });

  logger.info("Graceful shutdown handlers registered");
};

export const isShuttingDown = (): boolean => state.isShuttingDown;

export const getActiveConnections = (): number => state.connections.size;

export type { GracefulShutdownOptions };
