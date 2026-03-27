import { readdirSync, statSync } from "fs";
import { IncomingMessage, ServerResponse } from "http";
import path from "path";
import { getConfig } from "./config/index.js";
import { ValidationError } from "./middleware/error-handler.js";
import { getLogger } from "./utils/logger.js";

export type FolderResBody = {
  folders: string[];
};

const ALLOWED_QUERY_PARAMS = ["sort", "order", "limit"];
const ALLOWED_SORT_FIELDS = ["name", "date"];
const ALLOWED_ORDERS = ["asc", "desc"];
const MAX_LIMIT = 1000;

interface QueryValidation {
  sort: "name" | "date";
  order: "asc" | "desc";
  limit?: number;
}

const validateQueryParams = (
  url: URL,
  logger: ReturnType<typeof getLogger>,
): QueryValidation => {
  const queryParams = Array.from(url.searchParams.keys());

  // Check for invalid query parameters
  for (const param of queryParams) {
    if (!ALLOWED_QUERY_PARAMS.includes(param)) {
      logger.warn("Invalid query parameter detected", { param });
      throw new ValidationError(`Invalid query parameter: ${param}`);
    }
  }

  // Validate sort parameter
  const sortParam = url.searchParams.get("sort");
  const sortValue = sortParam || "name";

  if (!ALLOWED_SORT_FIELDS.includes(sortValue)) {
    logger.warn("Invalid sort parameter", { sort: sortValue });
    throw new ValidationError("Invalid sort parameter. Use 'name' or 'date'.");
  }
  const sort = sortValue as "name" | "date";

  // Validate order parameter
  const orderParam = url.searchParams.get("order");
  const orderValue = orderParam || "asc";

  if (!ALLOWED_ORDERS.includes(orderValue)) {
    logger.warn("Invalid order parameter", { order: orderValue });
    throw new ValidationError("Invalid order parameter. Use 'asc' or 'desc'.");
  }
  const order = orderValue as "asc" | "desc";

  // Validate limit parameter
  let limit: number | undefined;
  const limitParam = url.searchParams.get("limit");

  if (limitParam !== null) {
    const limitNum = parseInt(limitParam, 10);

    if (isNaN(limitNum) || limitNum <= 0) {
      logger.warn("Invalid limit parameter", { limit: limitParam });
      throw new ValidationError(
        "Invalid limit parameter. Must be a positive number.",
      );
    }

    if (limitNum > MAX_LIMIT) {
      logger.warn("Limit parameter exceeds maximum", {
        limit: limitNum,
        maxLimit: MAX_LIMIT,
      });
      throw new ValidationError(`Limit parameter cannot exceed ${MAX_LIMIT}.`);
    }

    limit = limitNum;
  }

  return { sort, order, limit };
};

export const getProjectFolder = (
  req: IncomingMessage,
  res: ServerResponse,
  rootDir: string,
): void => {
  const logger = getLogger().child({ operation: "getProjectFolder" });
  const config = getConfig();

  try {
    const publicDir = path.join(rootDir, "public");
    const resolvedPublicDir = path.resolve(publicDir);

    // Construct URL for parsing query parameters
    const baseUrl = `http://${req.headers.host || "localhost"}`;
    const url = new URL(req.url || "/api/projects", baseUrl);

    // Validate query parameters
    let queryValidation: QueryValidation;
    try {
      queryValidation = validateQueryParams(url, logger);
    } catch (error) {
      if (error instanceof ValidationError) {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.setHeader("Cache-Control", "no-store");
        res.end(
          JSON.stringify({
            success: false,
            error: "Bad Request",
            message: error.message,
          }),
        );
        return;
      }
      throw error;
    }

    const { sort, order, limit } = queryValidation;

    logger.debug("Fetching project folders", {
      sort,
      order,
      limit,
      publicDir: resolvedPublicDir,
    });

    // Read directory contents
    let files;
    try {
      files = readdirSync(publicDir, { withFileTypes: true });
    } catch (err) {
      const errorCode = (err as NodeJS.ErrnoException).code;

      if (errorCode === "ENOENT") {
        logger.info("Public directory does not exist, returning empty list");
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.setHeader(
          "Cache-Control",
          "no-store, no-cache, must-revalidate, proxy-revalidate",
        );
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
        res.end(JSON.stringify({ folders: [] }));
        return;
      }

      if (errorCode === "EACCES" || errorCode === "EPERM") {
        logger.error("Permission denied accessing public directory", {
          publicDir: resolvedPublicDir,
        });
        res.statusCode = 403;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            success: false,
            error: "Forbidden",
            message: "Access denied to projects directory",
          }),
        );
        return;
      }

      throw err;
    }

    // Filter for directories only
    let folders = files.filter((file) => file.isDirectory());

    // Exclude system directories
    const excludedFolders = [
      "sounds",
      "node_modules",
      ".git",
      ".env",
      "dist",
      "build",
      ".DS_Store",
      "__pycache__",
      ".idea",
      ".vscode",
    ];

    folders = folders.filter((f) => {
      return !excludedFolders.includes(f.name);
    });

    logger.debug("Found folders", {
      count: folders.length,
      folders: folders.map((f) => f.name),
    });

    // Build folder data with stats
    let folderData = folders.map((folder) => {
      const folderPath = path.join(publicDir, folder.name);
      let stats = null;

      try {
        stats = statSync(folderPath);
      } catch {
        // Folder may have been deleted between readdir and stat
        logger.debug("Failed to stat folder (may have been deleted)", {
          folder: folder.name,
        });
      }

      return {
        name: folder.name,
        mtime: stats?.mtimeMs || 0,
      };
    });

    // Sort folders
    folderData.sort((a, b) => {
      if (sort === "date") {
        return order === "asc" ? a.mtime - b.mtime : b.mtime - a.mtime;
      }
      return order === "asc"
        ? a.name.localeCompare(b.name)
        : b.name.localeCompare(a.name);
    });

    // Extract folder names
    let folderNames = folderData.map((f) => f.name);

    // Apply limit
    if (limit) {
      folderNames = folderNames.slice(0, limit);
    }

    logger.info("Successfully retrieved project folders", {
      totalCount: folders.length,
      returnedCount: folderNames.length,
      sort,
      order,
    });

    // Set response headers with caching directives
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");

    // Cache control - short cache in production, no cache in development
    if (config.isProduction) {
      // Cache for 5 minutes in production
      res.setHeader("Cache-Control", "private, max-age=300");
    } else {
      // No cache in development
      res.setHeader(
        "Cache-Control",
        "no-store, no-cache, must-revalidate, proxy-revalidate",
      );
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    }

    res.end(JSON.stringify({ folders: folderNames }));
  } catch (e) {
    const error = e as Error;

    logger.error("Error retrieving project folders", {
      error: error.message,
      stack: config.isDevelopment ? error.stack : undefined,
    });

    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Cache-Control", "no-store");
      res.end(
        JSON.stringify({
          success: false,
          error: "Internal server error",
          message: config.isProduction
            ? "Failed to retrieve projects"
            : error.message,
        }),
      );
    }
  }
};

export default getProjectFolder;
