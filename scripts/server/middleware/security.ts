import { IncomingMessage, ServerResponse } from "http";
import { createRateLimiter } from "../utils/rate-limiter";

const TEN_MB = 10 * 1024 * 1024;
const FIVE_HUNDRED_MB = 500 * 1024 * 1024;

const ALLOWED_ORIGINS = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim())
  : ["http://localhost:3000", "http://localhost:5173"];

const isProduction = process.env.NODE_ENV === "production";

export function securityHeaders(
  _req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Permissions-Policy",
    "accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  );

  if (isProduction) {
    res.setHeader(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains; preload",
    );
  }

  res.setHeader("X-DNS-Prefetch-Control", "off");

  res.removeHeader("X-Powered-By");
  res.removeHeader("Server");

  next();
}

export function cors(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const origin = req.headers.origin;

  res.setHeader("Vary", "Origin");

  if (!origin) {
    return next();
  }

  if (isProduction) {
    if (ALLOWED_ORIGINS.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
  } else {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
  }

  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, DELETE, OPTIONS",
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-API-Key, X-Requested-With",
  );
  res.setHeader("Access-Control-Max-Age", "86400");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  next();
}

export function requestSizeLimit(
  maxSize: number,
): (req: IncomingMessage, res: ServerResponse, next: () => void) => void {
  return (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    const contentLength = parseInt(req.headers["content-length"] || "0", 10);

    if (contentLength > maxSize) {
      res.statusCode = 413;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: "Request entity too large",
          message: `Request body size exceeds limit of ${maxSize} bytes`,
        }),
      );
      return;
    }

    let received = 0;
    const originalOn = req.on.bind(req) as typeof req.on;

    (req as IncomingMessage & { on: typeof originalOn }).on = function (
      event: string,
      listener: (...args: unknown[]) => void,
    ): IncomingMessage {
      if (event === "data") {
        const wrappedListener = (chunk: Buffer) => {
          received += chunk.length;
          if (received > maxSize) {
            res.statusCode = 413;
            res.setHeader("Content-Type", "application/json");
            res.end(
              JSON.stringify({
                error: "Request entity too large",
                message: `Request body size exceeds limit of ${maxSize} bytes`,
              }),
            );
            req.destroy();
            return;
          }
          (listener as (chunk: Buffer) => void)(chunk);
        };
        return originalOn(event as never, wrappedListener as never);
      }
      return originalOn(event as never, listener as never);
    } as typeof originalOn;

    next();
  };
}

export function jsonSizeLimit(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const contentType = req.headers["content-type"] || "";

  if (contentType.includes("application/json")) {
    return requestSizeLimit(TEN_MB)(req, res, next);
  }

  next();
}

export function fileUploadSizeLimit(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const contentType = req.headers["content-type"] || "";

  if (
    contentType.includes("multipart/form-data") ||
    req.url?.includes("/api/upload")
  ) {
    return requestSizeLimit(FIVE_HUNDRED_MB)(req, res, next);
  }

  next();
}

const API_KEYS = new Set<string>();

function loadApiKeys(): void {
  const envKey = process.env.API_KEY;
  if (envKey) {
    API_KEYS.add(envKey);
  }

  const envKeys = process.env.API_KEYS;
  if (envKeys) {
    envKeys.split(",").forEach((key) => {
      const trimmed = key.trim();
      if (trimmed) {
        API_KEYS.add(trimmed);
      }
    });
  }
}

loadApiKeys();

export function apiKeyAuth(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  if (process.env.DISABLE_API_KEY_AUTH === "true") {
    return next();
  }

  const apiKey = req.headers["x-api-key"];

  if (!apiKey || typeof apiKey !== "string") {
    res.statusCode = 401;
    res.setHeader("Content-Type", "application/json");
    res.setHeader("WWW-Authenticate", "ApiKey");
    res.end(
      JSON.stringify({
        error: "Unauthorized",
        message: "API key is required. Provide it in the X-API-Key header.",
      }),
    );
    return;
  }

  if (!API_KEYS.has(apiKey)) {
    res.statusCode = 403;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        error: "Forbidden",
        message: "Invalid API key",
      }),
    );
    return;
  }

  next();
}

export function apiKeyAuthOptional(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const apiKey = req.headers["x-api-key"];

  if (apiKey && typeof apiKey === "string" && API_KEYS.has(apiKey)) {
    (req as IncomingMessage & { authenticated: boolean }).authenticated = true;
  }

  next();
}

export function createGlobalRateLimiter() {
  const windowMs = parseInt(process.env.RATE_LIMIT_WINDOW_MS || "900000", 10);
  const maxRequests = parseInt(
    process.env.RATE_LIMIT_MAX_REQUESTS || "100",
    10,
  );

  return createRateLimiter({
    windowMs,
    maxRequests,
  });
}

export function requestLogger(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  const start = Date.now();
  const ip =
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown";

  const originalEnd = res.end.bind(res);

  res.end = function (
    chunk?: unknown,
    encoding?: unknown,
    cb?: () => void,
  ): typeof res {
    const duration = Date.now() - start;
    const timestamp = new Date().toISOString();
    const method = req.method;
    const url = req.url;
    const status = res.statusCode;

    console.log(
      `[${timestamp}] ${method} ${url} ${status} - ${duration}ms - ${ip}`,
    );

    return originalEnd(chunk as never, encoding as never, cb);
  };

  next();
}

export function errorHandler(
  err: Error,
  _req: IncomingMessage,
  res: ServerResponse,
  _next: () => void,
): void {
  console.error("Server error:", err);

  if (res.headersSent) {
    return;
  }

  res.statusCode = res.statusCode >= 400 ? res.statusCode : 500;
  res.setHeader("Content-Type", "application/json");

  const isProduction = process.env.NODE_ENV === "production";

  res.end(
    JSON.stringify({
      error: "Internal server error",
      message: isProduction ? "An unexpected error occurred" : err.message,
      ...(isProduction ? {} : { stack: err.stack }),
    }),
  );
}

export function contentTypeValidation(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  if (
    req.method === "GET" ||
    req.method === "HEAD" ||
    req.method === "OPTIONS"
  ) {
    return next();
  }

  const contentType = req.headers["content-type"];

  if (req.url?.includes("/api/upload")) {
    return next();
  }

  if (req.url?.includes("/api/")) {
    if (!contentType) {
      res.statusCode = 400;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: "Bad Request",
          message: "Content-Type header is required",
        }),
      );
      return;
    }

    if (!contentType.includes("application/json")) {
      res.statusCode = 415;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          error: "Unsupported Media Type",
          message: "Content-Type must be application/json",
        }),
      );
      return;
    }
  }

  next();
}

export function healthCheck(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  if (req.url === "/health" || req.url === "/healthz") {
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        status: "healthy",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        version: process.env.npm_package_version || "unknown",
      }),
    );
    return;
  }

  next();
}

export function strictTransportSecurity(
  req: IncomingMessage,
  res: ServerResponse,
  next: () => void,
): void {
  if (isProduction && req.headers["x-forwarded-proto"] === "http") {
    const httpsUrl = `https://${req.headers.host}${req.url}`;
    res.statusCode = 301;
    res.setHeader("Location", httpsUrl);
    res.end();
    return;
  }

  next();
}
