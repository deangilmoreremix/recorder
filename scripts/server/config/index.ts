import { config as loadEnv } from "dotenv";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

loadEnv({ path: path.join(__dirname, "..", "..", "..", ".env") });
loadEnv({
  path: path.join(
    __dirname,
    "..",
    "..",
    "..",
    `.env.${process.env.NODE_ENV || "development"}`,
  ),
});

type NodeEnv = "development" | "production" | "test";

interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: NodeEnv;
  trustProxy: boolean;
}

interface SecurityConfig {
  corsOrigins: string[];
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  apiKeyHeader: string;
}

interface UploadConfig {
  maxFileSize: number;
  allowedMimeTypes: string[];
  uploadDir: string;
  chunkSize: number;
}

interface AuthConfig {
  apiKeys: string[];
  requireAuth: boolean;
  sessionTimeoutMs: number;
}

type LogLevel = "error" | "warn" | "info" | "debug";
type LogFormat = "json" | "pretty";
type LogDestination = "console" | "file" | "both";

interface LoggingConfig {
  level: LogLevel;
  format: LogFormat;
  destination: LogDestination;
  logDir: string;
  maxFiles: number;
}

export interface Config {
  server: ServerConfig;
  security: SecurityConfig;
  upload: UploadConfig;
  auth: AuthConfig;
  logging: LoggingConfig;
  isDevelopment: boolean;
  isProduction: boolean;
  isTest: boolean;
}

class ConfigValidationError extends Error {
  constructor(message: string) {
    super(`Configuration Error: ${message}`);
    this.name = "ConfigValidationError";
  }
}

const parseNumber = (
  value: string | undefined,
  defaultValue: number,
  name: string,
): number => {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new ConfigValidationError(
      `${name} must be a valid number, got: "${value}"`,
    );
  }
  if (parsed < 0) {
    throw new ConfigValidationError(
      `${name} must be a non-negative number, got: ${parsed}`,
    );
  }
  return parsed;
};

const parseString = (
  value: string | undefined,
  defaultValue: string,
  name: string,
  required = false,
): string => {
  if (value === undefined || value === "") {
    if (required) {
      throw new ConfigValidationError(
        `${name} is required but not provided. Set the ${name} environment variable.`,
      );
    }
    return defaultValue;
  }
  return value.trim();
};

const parseArray = (
  value: string | undefined,
  defaultValue: string[],
  name: string,
  required = false,
): string[] => {
  if (value === undefined || value === "") {
    if (required) {
      throw new ConfigValidationError(
        `${name} is required but not provided. Set the ${name} environment variable with comma-separated values.`,
      );
    }
    return defaultValue;
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const parseBoolean = (
  value: string | undefined,
  defaultValue: boolean,
): boolean => {
  if (value === undefined || value === "") {
    return defaultValue;
  }
  const normalized = value.toLowerCase().trim();
  return normalized === "true" || normalized === "1" || normalized === "yes";
};

const validateNodeEnv = (value: string | undefined): NodeEnv => {
  const validEnvs: NodeEnv[] = ["development", "production", "test"];
  const env = (value || "development") as NodeEnv;
  if (!validEnvs.includes(env)) {
    throw new ConfigValidationError(
      `NODE_ENV must be one of: ${validEnvs.join(", ")}, got: "${value}"`,
    );
  }
  return env;
};

const validateLogLevel = (value: string | undefined): LogLevel => {
  const validLevels: LogLevel[] = ["error", "warn", "info", "debug"];
  const level = (value || "info") as LogLevel;
  if (!validLevels.includes(level)) {
    throw new ConfigValidationError(
      `LOG_LEVEL must be one of: ${validLevels.join(", ")}, got: "${value}"`,
    );
  }
  return level;
};

const validateLogFormat = (
  value: string | undefined,
  nodeEnv: NodeEnv,
): LogFormat => {
  const validFormats: LogFormat[] = ["json", "pretty"];
  const defaultFormat: LogFormat = nodeEnv === "production" ? "json" : "pretty";
  const format = (value || defaultFormat) as LogFormat;
  if (!validFormats.includes(format)) {
    throw new ConfigValidationError(
      `LOG_FORMAT must be one of: ${validFormats.join(", ")}, got: "${value}"`,
    );
  }
  return format;
};

const validateLogDestination = (
  value: string | undefined,
  nodeEnv: NodeEnv,
): LogDestination => {
  const validDestinations: LogDestination[] = ["console", "file", "both"];
  const defaultDest: LogDestination =
    nodeEnv === "production" ? "file" : "console";
  const dest = (value || defaultDest) as LogDestination;
  if (!validDestinations.includes(dest)) {
    throw new ConfigValidationError(
      `LOG_DESTINATION must be one of: ${validDestinations.join(", ")}, got: "${value}"`,
    );
  }
  return dest;
};

const createConfig = (): Config => {
  const nodeEnv = validateNodeEnv(process.env.NODE_ENV);
  const isDevelopment = nodeEnv === "development";
  const isProduction = nodeEnv === "production";
  const isTest = nodeEnv === "test";

  const port = parseNumber(process.env.PORT, 4000, "PORT");
  const host = parseString(process.env.HOST, "0.0.0.0", "HOST");

  if (port < 1 || port > 65535) {
    throw new ConfigValidationError(
      `PORT must be between 1 and 65535, got: ${port}`,
    );
  }

  const corsOrigins = parseArray(
    process.env.CORS_ORIGIN,
    isDevelopment ? ["http://localhost:3000", "http://localhost:5173"] : [],
    "CORS_ORIGIN",
    isProduction,
  );

  if (isProduction && corsOrigins.length === 0) {
    throw new ConfigValidationError(
      "CORS_ORIGIN is required in production. Set it to your production domain(s).",
    );
  }

  const apiKeys = parseArray(
    process.env.API_KEYS,
    isDevelopment ? ["dev-api-key-change-in-production"] : [],
    "API_KEYS",
    isProduction,
  );

  if (isProduction && apiKeys.length === 0) {
    throw new ConfigValidationError(
      "API_KEYS is required in production. Set at least one valid API key.",
    );
  }

  if (isProduction && apiKeys.some((key) => key.length < 32)) {
    throw new ConfigValidationError(
      "All API keys must be at least 32 characters long for security.",
    );
  }

  const rateLimitWindowMs = parseNumber(
    process.env.RATE_LIMIT_WINDOW_MS,
    15 * 60 * 1000,
    "RATE_LIMIT_WINDOW_MS",
  );
  const rateLimitMaxRequests = parseNumber(
    process.env.RATE_LIMIT_MAX_REQUESTS,
    100,
    "RATE_LIMIT_MAX_REQUESTS",
  );
  const maxFileSize = parseNumber(
    process.env.MAX_FILE_SIZE,
    500 * 1024 * 1024,
    "MAX_FILE_SIZE",
  );
  const sessionTimeoutMs = parseNumber(
    process.env.SESSION_TIMEOUT_MS,
    24 * 60 * 60 * 1000,
    "SESSION_TIMEOUT_MS",
  );

  const rootDir = path.join(__dirname, "..", "..", "..");

  return {
    server: {
      port,
      host,
      nodeEnv,
      trustProxy: parseBoolean(process.env.TRUST_PROXY, isProduction),
    },
    security: {
      corsOrigins,
      rateLimitWindowMs,
      rateLimitMaxRequests,
      apiKeyHeader: parseString(
        process.env.API_KEY_HEADER,
        "x-api-key",
        "API_KEY_HEADER",
      ),
    },
    upload: {
      maxFileSize,
      allowedMimeTypes: parseArray(
        process.env.ALLOWED_MIME_TYPES,
        [
          "video/webm",
          "video/mp4",
          "video/quicktime",
          "application/octet-stream",
        ],
        "ALLOWED_MIME_TYPES",
      ),
      uploadDir: parseString(
        process.env.UPLOAD_DIR,
        path.join(rootDir, "uploads"),
        "UPLOAD_DIR",
      ),
      chunkSize: parseNumber(process.env.CHUNK_SIZE, 64 * 1024, "CHUNK_SIZE"),
    },
    auth: {
      apiKeys,
      requireAuth: parseBoolean(process.env.REQUIRE_AUTH, isProduction),
      sessionTimeoutMs,
    },
    logging: {
      level: validateLogLevel(process.env.LOG_LEVEL),
      format: validateLogFormat(process.env.LOG_FORMAT, nodeEnv),
      destination: validateLogDestination(process.env.LOG_DESTINATION, nodeEnv),
      logDir: parseString(
        process.env.LOG_DIR,
        path.join(rootDir, "logs"),
        "LOG_DIR",
      ),
      maxFiles: parseNumber(process.env.LOG_MAX_FILES, 7, "LOG_MAX_FILES"),
    },
    isDevelopment,
    isProduction,
    isTest,
  };
};

let configInstance: Config | null = null;

export const getConfig = (): Config => {
  if (configInstance === null) {
    configInstance = createConfig();
  }
  return configInstance;
};

export const resetConfig = (): void => {
  configInstance = null;
};

export const validateConfig = (): void => {
  try {
    const config = getConfig();
    if (config.isProduction) {
      console.log("✓ Configuration validated for production");
    }
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
};

export default getConfig;
