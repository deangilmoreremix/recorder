import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "../config/index.js";
import { getLogger } from "../utils/logger.js";

interface ErrorResponse {
  success: false;
  error: {
    message: string;
    code?: string;
    details?: unknown;
  };
  requestId?: string;
}

interface ApiError extends Error {
  statusCode?: number;
  code?: string;
  details?: unknown;
  isOperational?: boolean;
}

class ValidationError extends Error implements ApiError {
  public statusCode = 400;
  public code = "VALIDATION_ERROR";
  public isOperational = true;

  constructor(
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

class AuthenticationError extends Error implements ApiError {
  public statusCode = 401;
  public code = "AUTHENTICATION_ERROR";
  public isOperational = true;

  constructor(message = "Authentication required") {
    super(message);
    this.name = "AuthenticationError";
  }
}

class AuthorizationError extends Error implements ApiError {
  public statusCode = 403;
  public code = "AUTHORIZATION_ERROR";
  public isOperational = true;

  constructor(message = "Access denied") {
    super(message);
    this.name = "AuthorizationError";
  }
}

class NotFoundError extends Error implements ApiError {
  public statusCode = 404;
  public code = "NOT_FOUND";
  public isOperational = true;

  constructor(resource = "Resource") {
    super(`${resource} not found`);
    this.name = "NotFoundError";
  }
}

class RateLimitError extends Error implements ApiError {
  public statusCode = 429;
  public code = "RATE_LIMIT_EXCEEDED";
  public isOperational = true;
  public retryAfter?: number;

  constructor(message = "Rate limit exceeded", retryAfter?: number) {
    super(message);
    this.name = "RateLimitError";
    this.retryAfter = retryAfter;
  }
}

class InternalError extends Error implements ApiError {
  public statusCode = 500;
  public code = "INTERNAL_ERROR";
  public isOperational = false;

  constructor(message = "Internal server error") {
    super(message);
    this.name = "InternalError";
  }
}

const generateRequestId = (): string => {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
};

const isApiRequest = (req: IncomingMessage): boolean => {
  const contentType = req.headers["content-type"] || "";
  const acceptHeader = req.headers["accept"] || "";
  const url = req.url || "";

  return (
    contentType.includes("application/json") ||
    acceptHeader.includes("application/json") ||
    url.startsWith("/api/")
  );
};

const sanitizeErrorMessage = (
  error: ApiError,
  isProduction: boolean,
): string => {
  if (!isProduction) {
    return error.message;
  }

  if (error.isOperational) {
    return error.message;
  }

  return "An unexpected error occurred";
};

const buildErrorResponse = (
  error: ApiError,
  requestId: string,
  isProduction: boolean,
): ErrorResponse => {
  const response: ErrorResponse = {
    success: false,
    error: {
      message: sanitizeErrorMessage(error, isProduction),
      code: error.code || "INTERNAL_ERROR",
    },
    requestId,
  };

  if (!isProduction) {
    response.error.details = {
      stack: error.stack,
      ...(error.details ? (error.details as Record<string, unknown>) : {}),
    };
  } else if (error.isOperational && error.details) {
    response.error.details = error.details;
  }

  return response;
};

const buildHtmlErrorResponse = (
  error: ApiError,
  requestId: string,
  isProduction: boolean,
): string => {
  const message = sanitizeErrorMessage(error, isProduction);
  const code = error.code || "INTERNAL_ERROR";
  const statusCode = error.statusCode || 500;

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Error ${statusCode}</title>
  <style>
    body { font-family: system-ui, sans-serif; max-width: 600px; margin: 50px auto; padding: 20px; }
    h1 { color: #e74c3c; }
    .error-code { color: #7f8c8d; font-size: 14px; }
    .request-id { color: #95a5a6; font-size: 12px; margin-top: 20px; }
  </style>
</head>
<body>
  <h1>Error ${statusCode}</h1>
  <p>${escapeHtml(message)}</p>
  <p class="error-code">Code: ${escapeHtml(code)}</p>
  <p class="request-id">Request ID: ${escapeHtml(requestId)}</p>
</body>
</html>
  `.trim();
};

const escapeHtml = (text: string): string => {
  const div = { toString: () => text };
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
};

const getStatusCode = (error: ApiError): number => {
  return error.statusCode || 500;
};

const getHeaders = (error: ApiError): Record<string, string> => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (error instanceof RateLimitError && error.retryAfter) {
    headers["Retry-After"] = String(error.retryAfter);
  }

  return headers;
};

export const createErrorHandler = (config: Config) => {
  const logger = getLogger();

  return (
    error: Error | ApiError,
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    const requestId = generateRequestId();
    const apiError: ApiError =
      "statusCode" in error
        ? (error as ApiError)
        : new InternalError(error.message);

    const logContext = {
      requestId,
      method: req.method,
      url: req.url,
      errorCode: apiError.code,
      errorName: apiError.name,
      isOperational: apiError.isOperational,
      statusCode: getStatusCode(apiError),
    };

    if (apiError.statusCode && apiError.statusCode >= 500) {
      logger.error("Server error", { ...logContext, stack: error.stack });
    } else {
      logger.warn("Client error", logContext);
    }

    if (res.headersSent) {
      logger.error("Headers already sent, cannot send error response", {
        requestId,
      });
      return;
    }

    const statusCode = getStatusCode(apiError);
    const headers = getHeaders(apiError);

    Object.entries(headers).forEach(([key, value]) => {
      res.setHeader(key, value);
    });

    res.statusCode = statusCode;

    if (isApiRequest(req)) {
      const response = buildErrorResponse(
        apiError,
        requestId,
        config.isProduction,
      );
      res.end(JSON.stringify(response));
    } else {
      res.setHeader("Content-Type", "text/html");
      const html = buildHtmlErrorResponse(
        apiError,
        requestId,
        config.isProduction,
      );
      res.end(html);
    }
  };
};

export const asyncHandler = (
  fn: (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ) => Promise<void>,
) => {
  return (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

export {
  AuthenticationError,
  AuthorizationError,
  InternalError,
  NotFoundError,
  RateLimitError,
  ValidationError,
};

export type { ApiError, ErrorResponse };
