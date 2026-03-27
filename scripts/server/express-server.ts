import react from "@vitejs/plugin-react-swc";
import connect from "connect";
import type { Server } from "node:http";
import {
  createServer as createHttpServer,
  IncomingMessage,
  ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createViteServer } from "vite";
import { getConfig, validateConfig } from "./config/index.js";
import { CREATE_FOLDER, GET_FOLDERS, UPLOAD_VIDEO } from "./constants";
import { createProject } from "./create-project";
import { handleVideoUpload } from "./handle-video";
import { indexHtmlDev } from "./index-html";
import {
  asyncHandler,
  createErrorHandler,
} from "./middleware/error-handler.js";
import {
  apiKeyAuth,
  contentTypeValidation,
  cors,
  createGlobalRateLimiter,
  fileUploadSizeLimit,
  healthCheck,
  jsonSizeLimit,
  requestLogger,
  securityHeaders,
  strictTransportSecurity,
} from "./middleware/security";
import { getProjectFolder } from "./projects";
import { setupGracefulShutdown } from "./utils/graceful-shutdown.js";
import { closeLogger, initializeLogger } from "./utils/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

interface ServerInstance {
  server: Server;
  vite: Awaited<ReturnType<typeof createViteServer>>;
  close: () => Promise<void>;
}

export const startServer = async (): Promise<ServerInstance> => {
  // Validate configuration first
  validateConfig();

  const config = getConfig();

  // Initialize logger
  const logger = initializeLogger(config, "remotion-recorder-server");

  logger.info("Starting server initialization", {
    nodeEnv: config.server.nodeEnv,
    port: config.server.port,
    host: config.server.host,
  });

  const app = connect();
  const rateLimiter = createGlobalRateLimiter();

  const rootDir = path.join(__dirname, "..", "..");
  const publicDir = path.join(rootDir, "public");

  let vite: Awaited<ReturnType<typeof createViteServer>>;

  try {
    vite = await createViteServer({
      configFile: false,
      root: rootDir,
      server: {
        middlewareMode: true,
        watch: {
          ignored: [path.join(rootDir, "whisper.cpp/**")],
        },
      },
      appType: "custom",
      plugins: [react()],
      publicDir,
    });

    logger.debug("Vite server created successfully");
  } catch (error) {
    logger.error("Failed to create Vite server", {
      error: (error as Error).message,
    });
    throw error;
  }

  // Security middleware - order matters
  app.use(requestLogger);
  app.use(securityHeaders);
  app.use(cors);
  app.use(healthCheck);

  if (config.isProduction) {
    app.use(strictTransportSecurity);
  }

  app.use(rateLimiter);
  app.use(contentTypeValidation);
  app.use(jsonSizeLimit);
  app.use(fileUploadSizeLimit);

  // Vite middleware for non-API routes
  app.use((req, res, next) => {
    if (req.url?.startsWith("/api/")) {
      return next();
    }
    vite.middlewares.handle(req, res, next);
  });

  // API Routes with optional authentication
  app.use(
    GET_FOLDERS,
    asyncHandler(async (req: IncomingMessage, res: ServerResponse) => {
      if (config.auth.requireAuth) {
        await new Promise<void>((resolve, reject) => {
          apiKeyAuth(req, res, (err?: Error) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
      getProjectFolder(req, res, rootDir);
    }),
  );

  app.use(
    CREATE_FOLDER,
    asyncHandler(async (req: IncomingMessage, res: ServerResponse) => {
      if (config.auth.requireAuth) {
        await new Promise<void>((resolve, reject) => {
          apiKeyAuth(req, res, (err?: Error) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
      await createProject(req, res, rootDir);
    }),
  );

  app.use(
    UPLOAD_VIDEO,
    asyncHandler(async (req: IncomingMessage, res: ServerResponse) => {
      if (config.auth.requireAuth) {
        await new Promise<void>((resolve, reject) => {
          apiKeyAuth(req, res, (err?: Error) => {
            if (err) reject(err);
            else resolve();
          });
        });
      }
      await handleVideoUpload(req, res);
    }),
  );

  // SPA fallback - must be last
  app.use("/", indexHtmlDev(vite, rootDir));

  // Error handling middleware - must be after all routes
  const errorHandler = createErrorHandler(config);
  app.use(
    (
      err: Error,
      req: IncomingMessage,
      res: ServerResponse,
      _next: () => void,
    ) => {
      errorHandler(err, req, res, _next);
    },
  );

  // Create HTTP server
  const server = createHttpServer(app);

  // Track active connections for graceful shutdown
  const connections = new Set<{
    socket: import("node:net").Socket;
    req: IncomingMessage;
  }>();

  server.on("connection", (socket) => {
    const connection = { socket, req: {} as IncomingMessage };
    connections.add(connection);

    socket.on("close", () => {
      connections.delete(connection);
    });
  });

  // Start listening
  return new Promise((resolve, reject) => {
    server.listen(config.server.port, config.server.host, () => {
      logger.info(`Server started successfully`, {
        url: `http://${config.server.host}:${config.server.port}`,
        environment: config.server.nodeEnv,
        apiKeyAuth: config.auth.requireAuth ? "enabled" : "disabled",
        corsOrigins: config.security.corsOrigins,
        rateLimit: `${config.security.rateLimitMaxRequests} requests per ${config.security.rateLimitWindowMs / 1000}s`,
      });

      // Setup graceful shutdown
      setupGracefulShutdown({
        server,
        timeoutMs: 30000,
        onShutdown: async () => {
          logger.info("Shutdown handler executing");

          // Close Vite server
          try {
            await vite.close();
            logger.info("Vite server closed");
          } catch (error) {
            logger.error("Error closing Vite server", {
              error: (error as Error).message,
            });
          }

          // Close logger
          await closeLogger();
        },
      });

      resolve({
        server,
        vite,
        close: async () => {
          logger.info("Manual server close requested");

          return new Promise((resolveClose, rejectClose) => {
            server.close((err) => {
              if (err) {
                logger.error("Error closing server", { error: err.message });
                rejectClose(err);
                return;
              }

              vite
                .close()
                .then(() => closeLogger())
                .then(() => {
                  logger.info("Server closed successfully");
                  resolveClose();
                })
                .catch(rejectClose);
            });
          });
        },
      });
    });

    server.on("error", (error) => {
      logger.error("Server startup error", { error: (error as Error).message });
      reject(error);
    });
  });
};

export type { ServerInstance };
export default startServer;
