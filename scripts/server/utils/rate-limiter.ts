import { IncomingMessage, ServerResponse } from "http";

interface RateLimitEntry {
  count: number;
  resetTime: number;
}

interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
}

const ipRequests = new Map<string, RateLimitEntry>();

function getClientIP(req: IncomingMessage): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") {
    return forwarded.split(",")[0].trim();
  }
  const realIP = req.headers["x-real-ip"];
  if (typeof realIP === "string") {
    return realIP;
  }
  return req.socket.remoteAddress || "unknown";
}

function cleanupOldEntries(): void {
  const now = Date.now();
  for (const [ip, entry] of ipRequests.entries()) {
    if (entry.resetTime < now) {
      ipRequests.delete(ip);
    }
  }
}

export function createRateLimiter(
  options: RateLimiterOptions,
): (req: IncomingMessage, res: ServerResponse, next: () => void) => void {
  const { windowMs, maxRequests } = options;

  setInterval(cleanupOldEntries, windowMs);

  return (
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): void => {
    const ip = getClientIP(req);
    const now = Date.now();

    const entry = ipRequests.get(ip);

    if (!entry || entry.resetTime < now) {
      ipRequests.set(ip, {
        count: 1,
        resetTime: now + windowMs,
      });
      return next();
    }

    if (entry.count >= maxRequests) {
      const retryAfter = Math.ceil((entry.resetTime - now) / 1000);
      res.statusCode = 429;
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Retry-After", retryAfter.toString());
      res.end(
        JSON.stringify({
          error: "Too many requests",
          message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`,
          retryAfter,
        }),
      );
      return;
    }

    entry.count++;
    return next();
  };
}

export function getRateLimitInfo(
  req: IncomingMessage,
): { remaining: number; resetTime: number } | null {
  const ip = getClientIP(req);
  const entry = ipRequests.get(ip);

  if (!entry) {
    return null;
  }

  return {
    remaining: Math.max(0, entry.count),
    resetTime: entry.resetTime,
  };
}

export function clearRateLimit(ip: string): void {
  ipRequests.delete(ip);
}
