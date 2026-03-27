import { IncomingMessage } from "http";

const VALID_PROJECT_NAME_REGEX = /^[a-zA-Z0-9_-]+$/;
const MAX_PROJECT_NAME_LENGTH = 50;
const PATH_TRAVERSAL_PATTERNS = /\.\.|\\|\/|~|%|\$/;

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export interface FileValidationOptions {
  maxSizeBytes?: number;
  allowedMimeTypes?: string[];
  allowedExtensions?: string[];
}

export function validateProjectName(projectName: string): ValidationResult {
  if (!projectName || typeof projectName !== "string") {
    return {
      valid: false,
      error: "Project name is required",
    };
  }

  const trimmed = projectName.trim();

  if (trimmed.length === 0) {
    return {
      valid: false,
      error: "Project name cannot be empty",
    };
  }

  if (trimmed.length > MAX_PROJECT_NAME_LENGTH) {
    return {
      valid: false,
      error: `Project name must be ${MAX_PROJECT_NAME_LENGTH} characters or less`,
    };
  }

  if (PATH_TRAVERSAL_PATTERNS.test(trimmed)) {
    return {
      valid: false,
      error: "Project name contains invalid characters",
    };
  }

  if (!VALID_PROJECT_NAME_REGEX.test(trimmed)) {
    return {
      valid: false,
      error:
        "Project name can only contain alphanumeric characters, hyphens, and underscores",
    };
  }

  if (/^[-_]/.test(trimmed)) {
    return {
      valid: false,
      error: "Project name cannot start with a hyphen or underscore",
    };
  }

  if (/[-_]$/.test(trimmed)) {
    return {
      valid: false,
      error: "Project name cannot end with a hyphen or underscore",
    };
  }

  const reservedNames = [
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9",
  ];

  if (reservedNames.includes(trimmed.toUpperCase())) {
    return {
      valid: false,
      error: "Project name uses a reserved system name",
    };
  }

  return { valid: true };
}

export function validateFileUpload(
  filename: string,
  options: FileValidationOptions = {},
): ValidationResult {
  const {
    maxSizeBytes = 500 * 1024 * 1024,
    allowedMimeTypes = ["video/webm", "video/mp4", "video/x-matroska"],
    allowedExtensions = [".webm", ".mp4", ".mkv"],
  } = options;

  if (!filename || typeof filename !== "string") {
    return {
      valid: false,
      error: "Filename is required",
    };
  }

  if (filename.length > 255) {
    return {
      valid: false,
      error: "Filename too long",
    };
  }

  if (PATH_TRAVERSAL_PATTERNS.test(filename)) {
    return {
      valid: false,
      error: "Filename contains invalid characters",
    };
  }

  const normalizedFilename = filename.replace(/\0/g, "");

  const hasAllowedExtension = allowedExtensions.some((ext) =>
    normalizedFilename.toLowerCase().endsWith(ext),
  );

  if (!hasAllowedExtension) {
    return {
      valid: false,
      error: `Invalid file extension. Allowed: ${allowedExtensions.join(", ")}`,
    };
  }

  const dangerousExtensions = [
    ".exe",
    ".bat",
    ".cmd",
    ".sh",
    ".php",
    ".jsp",
    ".asp",
    ".aspx",
    ".dll",
    ".bin",
  ];

  const lowerFilename = normalizedFilename.toLowerCase();
  for (const ext of dangerousExtensions) {
    if (lowerFilename.endsWith(ext)) {
      return {
        valid: false,
        error: "File type not allowed for security reasons",
      };
    }
  }

  return { valid: true };
}

export function sanitizeInput(input: string): string {
  if (!input || typeof input !== "string") {
    return "";
  }

  let sanitized = input
    .replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f\x7f]/g, "")
    .replace(/[<>]/g, "")
    .trim();

  sanitized = sanitized
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");

  sanitized = sanitized.replace(/\s+/g, " ");

  return sanitized;
}

export function sanitizeObject<T extends Record<string, unknown>>(
  obj: T,
): Record<string, string> {
  const result: Record<string, string> = {};

  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") {
      result[key] = sanitizeInput(value);
    } else if (typeof value === "number" || typeof value === "boolean") {
      result[key] = String(value);
    } else {
      result[key] = "";
    }
  }

  return result;
}

export function validateContentType(
  req: IncomingMessage,
  expectedTypes: string[],
): boolean {
  const contentType = req.headers["content-type"] || "";
  return expectedTypes.some((type) => contentType.includes(type));
}

export function isValidJSON(str: string): boolean {
  try {
    JSON.parse(str);
    return true;
  } catch {
    return false;
  }
}

export function safeParseJSON<T>(str: string): { success: true; data: T } | { success: false; error: string } {
  try {
    const data = JSON.parse(str) as T;
    return { success: true, data };
  } catch (e) {
    return {
      success: false,
      error: `Invalid JSON: ${(e as Error).message}`,
    };
  }
}
