import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "../config/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type LogLevel = "error" | "warn" | "info" | "debug";

interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: Record<string, unknown>;
  requestId?: string;
}

interface LoggerOptions {
  config: Config;
  serviceName?: string;
}

const LOG_LEVELS: Record<LogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  debug: 3,
};

const SENSITIVE_FIELDS = [
  "apiKey",
  "api-key",
  "api_key",
  "x-api-key",
  "password",
  "token",
  "secret",
  "authorization",
  "cookie",
  "session",
];

const sanitizeValue = (key: string, value: unknown): unknown => {
  const lowerKey = key.toLowerCase();
  if (SENSITIVE_FIELDS.some((field) => lowerKey.includes(field))) {
    return "[REDACTED]";
  }
  if (typeof value === "object" && value !== null) {
    return sanitizeObject(value as Record<string, unknown>);
  }
  return value;
};

const sanitizeObject = (
  obj: Record<string, unknown>,
): Record<string, unknown> => {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    sanitized[key] = sanitizeValue(key, value);
  }
  return sanitized;
};

const sanitizeError = (error: Error): Record<string, unknown> => {
  const sanitized: Record<string, unknown> = {
    name: error.name,
    message: error.message,
  };
  return sanitized;
};

const formatTimestamp = (date: Date): string => {
  return date.toISOString();
};

const formatPretty = (entry: LogEntry): string => {
  const { timestamp, level, message, context } = entry;
  const levelColor = {
    error: "\x1b[31m",
    warn: "\x1b[33m",
    info: "\x1b[36m",
    debug: "\x1b[90m",
  }[level];
  const reset = "\x1b[0m";

  let output = `${timestamp} ${levelColor}[${level.toUpperCase()}]${reset} ${message}`;

  if (context && Object.keys(context).length > 0) {
    const contextStr = Object.entries(context)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(" ");
    output += ` | ${contextStr}`;
  }

  return output;
};

const formatJson = (entry: LogEntry): string => {
  return JSON.stringify(entry);
};

class Logger {
  private config: Config;
  private serviceName: string;
  private logFilePath: string | null = null;
  private writeStream: fs.WriteStream | null = null;
  private logBuffer: string[] = [];
  private flushInterval: ReturnType<typeof setInterval> | null = null;

  constructor(options: LoggerOptions) {
    this.config = options.config;
    this.serviceName = options.serviceName || "remotion-recorder";

    if (
      this.config.logging.destination === "file" ||
      this.config.logging.destination === "both"
    ) {
      this.initializeFileLogging();
    }

    if (this.config.isProduction) {
      this.flushInterval = setInterval(() => this.flushBuffer(), 1000);
    }
  }

  private initializeFileLogging(): void {
    const { logDir, maxFiles } = this.config.logging;

    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    this.cleanupOldLogs(logDir, maxFiles);

    const date = new Date().toISOString().split("T")[0];
    this.logFilePath = path.join(logDir, `${this.serviceName}-${date}.log`);

    this.writeStream = fs.createWriteStream(this.logFilePath, { flags: "a" });

    this.writeStream.on("error", (error) => {
      console.error("Failed to write to log file:", error.message);
    });
  }

  private cleanupOldLogs(logDir: string, maxFiles: number): void {
    try {
      const files = fs
        .readdirSync(logDir)
        .filter((file) => file.endsWith(".log"))
        .map((file) => ({
          name: file,
          path: path.join(logDir, file),
          stats: fs.statSync(path.join(logDir, file)),
        }))
        .sort((a, b) => b.stats.mtime.getTime() - a.stats.mtime.getTime());

      if (files.length >= maxFiles) {
        files.slice(maxFiles).forEach((file) => {
          try {
            fs.unlinkSync(file.path);
          } catch {}
        });
      }
    } catch {}
  }

  private flushBuffer(): void {
    if (this.logBuffer.length === 0 || !this.writeStream) {
      return;
    }

    const data = this.logBuffer.join("\n") + "\n";
    this.logBuffer = [];

    this.writeStream.write(data, (error) => {
      if (error) {
        console.error("Failed to flush log buffer:", error.message);
      }
    });
  }

  private shouldLog(level: LogLevel): boolean {
    return LOG_LEVELS[level] <= LOG_LEVELS[this.config.logging.level];
  }

  private createEntry(
    level: LogLevel,
    message: string,
    context?: Record<string, unknown>,
  ): LogEntry {
    const sanitizedContext = context ? sanitizeObject(context) : undefined;

    return {
      timestamp: formatTimestamp(new Date()),
      level,
      message,
      context: sanitizedContext,
    };
  }

  private output(entry: LogEntry): void {
    const formatted =
      this.config.logging.format === "json"
        ? formatJson(entry)
        : formatPretty(entry);

    if (
      this.config.logging.destination === "console" ||
      this.config.logging.destination === "both"
    ) {
      const consoleMethod =
        entry.level === "error"
          ? console.error
          : entry.level === "warn"
            ? console.warn
            : console.log;
      consoleMethod(formatted);
    }

    if (
      this.config.logging.destination === "file" ||
      this.config.logging.destination === "both"
    ) {
      this.logBuffer.push(formatted);
      if (!this.config.isProduction) {
        this.flushBuffer();
      }
    }
  }

  public error(message: string, context?: Record<string, unknown>): void {
    if (!this.shouldLog("error")) return;
    this.output(this.createEntry("error", message, context));
  }

  public warn(message: string, context?: Record<string, unknown>): void {
    if (!this.shouldLog("warn")) return;
    this.output(this.createEntry("warn", message, context));
  }

  public info(message: string, context?: Record<string, unknown>): void {
    if (!this.shouldLog("info")) return;
    this.output(this.createEntry("info", message, context));
  }

  public debug(message: string, context?: Record<string, unknown>): void {
    if (!this.shouldLog("debug")) return;
    this.output(this.createEntry("debug", message, context));
  }

  public logError(error: Error, context?: Record<string, unknown>): void {
    if (!this.shouldLog("error")) return;
    const errorContext = {
      ...context,
      error: sanitizeError(error),
    };
    this.output(this.createEntry("error", error.message, errorContext));
  }

  public child(bindings: Record<string, unknown>): Logger {
    const childLogger = Object.create(this);
    childLogger.createEntry = (
      level: LogLevel,
      message: string,
      context?: Record<string, unknown>,
    ) => {
      return this.createEntry(level, message, { ...bindings, ...context });
    };
    return childLogger;
  }

  public close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.flushInterval) {
        clearInterval(this.flushInterval);
        this.flushInterval = null;
      }

      this.flushBuffer();

      if (this.writeStream) {
        this.writeStream.end(() => {
          this.writeStream = null;
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

let globalLogger: Logger | null = null;

export const createLogger = (options: LoggerOptions): Logger => {
  return new Logger(options);
};

export const initializeLogger = (
  config: Config,
  serviceName?: string,
): Logger => {
  globalLogger = new Logger({ config, serviceName });
  return globalLogger;
};

export const getLogger = (): Logger => {
  if (globalLogger === null) {
    throw new Error("Logger not initialized. Call initializeLogger() first.");
  }
  return globalLogger;
};

export const closeLogger = async (): Promise<void> => {
  if (globalLogger) {
    await globalLogger.close();
    globalLogger = null;
  }
};

export { Logger };
export type { LogEntry, LogLevel, LoggerOptions };
