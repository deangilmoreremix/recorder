import { existsSync, mkdirSync } from "fs";
import { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { getConfig } from "./config/index.js";
import { ValidationError } from "./middleware/error-handler.js";
import {
  safeParseJSON,
  sanitizeInput,
  validateProjectName,
} from "./middleware/validation.js";
import { getLogger } from "./utils/logger.js";

export const createProject = async (
  req: IncomingMessage,
  res: ServerResponse,
  rootDir: string,
): Promise<void> => {
  const logger = getLogger().child({ operation: "createProject" });
  const config = getConfig();

  let data = "";

  try {
    // Parse request body
    const body = await new Promise<string>((resolve, reject) => {
      req.on("data", (chunk: Buffer) => {
        data += chunk.toString();

        // Check payload size against configured limit
        if (data.length > 1024 * 1024) {
          reject(
            new ValidationError("Request body too large", { maxSize: "1MB" }),
          );
          req.destroy();
          return;
        }
      });

      req.on("end", () => {
        resolve(data);
      });

      req.on("error", (err) => {
        reject(err);
      });
    });

    logger.debug("Received create project request", {
      bodyLength: body.length,
    });

    // Parse JSON body
    const parseResult = safeParseJSON<{ projectName: string }>(body);

    if (!parseResult.success) {
      logger.warn("Invalid JSON in create project request", {
        error: parseResult.error,
      });
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: parseResult.error,
        }),
      );
      return;
    }

    const { projectName } = parseResult.data;

    // Validate project name
    const validation = validateProjectName(projectName);

    if (!validation.valid) {
      logger.warn("Invalid project name", {
        projectName: sanitizeInput(projectName),
        error: validation.error,
      });
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: validation.error,
        }),
      );
      return;
    }

    // Sanitize and trim the project name
    const sanitizedName = projectName.trim();

    if (sanitizedName === "") {
      logger.warn("Empty project name after sanitization");
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: "Empty string is an invalid project name",
        }),
      );
      return;
    }

    // Construct and validate path
    const finalPath = path.join(rootDir, "public", sanitizedName);

    const resolvedPath = path.resolve(finalPath);
    const resolvedPublicDir = path.resolve(path.join(rootDir, "public"));

    // Path traversal check
    if (!resolvedPath.startsWith(resolvedPublicDir)) {
      logger.warn("Path traversal attempt detected", {
        resolvedPath,
        resolvedPublicDir,
      });
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: "Invalid project path",
        }),
      );
      return;
    }

    // Check if project already exists
    if (existsSync(finalPath)) {
      logger.warn("Project already exists", { projectName: sanitizedName });
      res.statusCode = 409;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: `Name conflict: A project named "${sanitizedName}" already exists. Choose another name.`,
        }),
      );
      return;
    }

    // Create project directory
    try {
      mkdirSync(finalPath, { recursive: false, mode: 0o755 });

      logger.info("Project created successfully", {
        projectName: sanitizedName,
        path: finalPath,
      });

      res.statusCode = 201;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: true,
          message: `Project "${sanitizedName}" created successfully.`,
          projectName: sanitizedName,
        }),
      );
    } catch (e) {
      logger.error("Error creating project directory", {
        projectName: sanitizedName,
        path: finalPath,
        error: (e as Error).message,
      });

      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          message: "Something went wrong while creating the new folder.",
        }),
      );
    }
  } catch (e) {
    const error = e as Error;

    // Check if it's already a validation error we handled
    if (res.headersSent) {
      logger.debug("Response already sent, skipping error handler");
      return;
    }

    logger.error("Unexpected error in createProject", {
      error: error.message,
      stack: config.isDevelopment ? error.stack : undefined,
    });

    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        success: false,
        message: "Internal server error",
      }),
    );
  }
};

export default createProject;
