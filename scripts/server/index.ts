import { StudioServerInternals } from "@remotion/studio-server";
import { spawn } from "child_process";
import { getConfig, validateConfig } from "./config/index.js";
import { startServer } from "./express-server";
import { closeLogger, initializeLogger } from "./utils/logger.js";

export const startStudioAndServer = async (): Promise<void> => {
  // Validate configuration first
  validateConfig();

  const config = getConfig();

  // Initialize logger
  const logger = initializeLogger(config, "remotion-studio");

  logger.info("Starting Remotion Studio and Server", {
    nodeEnv: config.server.nodeEnv,
  });

  let serverInstance: Awaited<ReturnType<typeof startServer>> | null = null;

  try {
    // Start the main server
    serverInstance = await startServer();

    logger.info("Server started, opening browser");

    // Open browser
    StudioServerInternals.openBrowser({
      url: `http://${config.server.host}:${config.server.port}`,
      browserArgs: undefined,
      browserFlag: undefined,
    });

    // Start Remotion Studio
    const bunxProcess = spawn("bun", ["x", "remotion", "studio"], {
      stdio: "inherit",
      shell: process.platform === "win32" ? "cmd.exe" : undefined,
      detached: false,
    });

    logger.info("Remotion Studio process spawned", {
      pid: bunxProcess.pid,
    });

    // Handle process errors
    process.on("uncaughtException", async (error) => {
      logger.error("Uncaught exception", {
        error: error.message,
        stack: error.stack,
      });

      bunxProcess.kill();

      if (serverInstance) {
        try {
          await serverInstance.close();
        } catch (closeError) {
          logger.error("Error closing server", {
            error: (closeError as Error).message,
          });
        }
      }

      await closeLogger();
      process.exit(1);
    });

    process.on("unhandledRejection", (reason) => {
      logger.error("Unhandled rejection", {
        reason: String(reason),
      });
    });

    // Handle Remotion process exit
    bunxProcess.on("exit", (code) => {
      logger.info(`Remotion Studio process exited with code ${code}`);
    });

    bunxProcess.on("error", (error) => {
      logger.error("Remotion Studio process error", {
        error: error.message,
      });
    });
  } catch (error) {
    logger.error("Failed to start studio and server", {
      error: (error as Error).message,
      stack: (error as Error).stack,
    });

    if (serverInstance) {
      try {
        await serverInstance.close();
      } catch {
        // Ignore close errors during cleanup
      }
    }

    await closeLogger();
    throw error;
  }
};

// Handle startup directly if this file is run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  startStudioAndServer().catch((error) => {
    console.error("Fatal error starting application:", error);
    process.exit(1);
  });
}

export default startStudioAndServer;
