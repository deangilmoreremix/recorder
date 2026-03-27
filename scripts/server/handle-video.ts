import fs, { createWriteStream } from "fs";
import { IncomingMessage, ServerResponse } from "http";
import os from "os";
import path from "path";
import { ensureWhisper } from "../captions/install-whisper";
import { convertVideo } from "../convert-video";
import { getConfig } from "./config/index.js";
import { ValidationError } from "./middleware/error-handler.js";
import {
  sanitizeInput,
  validateFileUpload,
  validateProjectName,
} from "./middleware/validation.js";
import { makeStreamPayload } from "./streaming";
import { transcribeVideo } from "./transcribe-video";
import { getLogger } from "./utils/logger.js";

interface VideoUploadParams {
  endDateAsString: string;
  folder: string;
  prefix: string;
  expectedFrames: number;
}

export const handleVideoUpload = async (
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> => {
  const logger = getLogger().child({ operation: "handleVideoUpload" });
  const config = getConfig();
  const MAX_FILE_SIZE = config.upload.maxFileSize;

  const url = req.url as string;
  let tempInput: string | null = null;

  try {
    // Parse and validate query parameters
    const params = new URLSearchParams(url.substring(url.indexOf("?") + 1));

    const endDateAsString = params.get("endDateAsString");
    const folder = params.get("folder");
    const prefix = params.get("prefix");
    const expectedFramesParam = params.get("expectedFrames");

    // Validate required parameters
    if (!prefix || typeof prefix !== "string" || !prefix.trim()) {
      throw new ValidationError("No 'prefix' provided");
    }

    if (
      !endDateAsString ||
      typeof endDateAsString !== "string" ||
      !endDateAsString.trim()
    ) {
      throw new ValidationError("No 'endDate' provided");
    }

    if (!folder || typeof folder !== "string" || !folder.trim()) {
      throw new ValidationError("No 'folder' provided");
    }

    const expectedFrames = Number(expectedFramesParam);
    if (
      typeof expectedFrames !== "number" ||
      isNaN(expectedFrames) ||
      expectedFrames <= 0
    ) {
      throw new ValidationError("No valid 'expectedFrames' provided");
    }

    // Validate folder name
    const folderValidation = validateProjectName(folder);
    if (!folderValidation.valid) {
      throw new ValidationError(
        `Invalid folder name: ${folderValidation.error}`,
      );
    }

    // Sanitize inputs
    const sanitizedPrefix = sanitizeInput(prefix)
      .replace(/[^a-zA-Z0-9_-]/g, "")
      .substring(0, 100);
    const sanitizedEndDate = sanitizeInput(endDateAsString)
      .replace(/[^0-9]/g, "")
      .substring(0, 20);

    if (!sanitizedPrefix || !sanitizedEndDate) {
      throw new ValidationError("Invalid prefix or date after sanitization");
    }

    const file = `${sanitizedPrefix}${sanitizedEndDate}.mp4`;

    // Validate file upload
    const fileValidation = validateFileUpload(file, {
      maxSizeBytes: MAX_FILE_SIZE,
      allowedExtensions: [".mp4"],
    });

    if (!fileValidation.valid) {
      throw new ValidationError(`Invalid file: ${fileValidation.error}`);
    }

    // Construct paths
    const publicDir = path.join(process.cwd(), "public");
    const folderPath = path.join(publicDir, folder);
    const filePath = path.join(folderPath, file);
    tempInput = path.join(
      os.tmpdir(),
      `${Date.now()}-${Math.random().toString(36).substring(2)}.webm`,
    );

    // Path traversal checks
    const resolvedFolderPath = path.resolve(folderPath);
    const resolvedPublicDir = path.resolve(publicDir);

    if (!resolvedFolderPath.startsWith(resolvedPublicDir)) {
      logger.warn("Path traversal attempt in folder path", {
        folderPath: resolvedFolderPath,
        publicDir: resolvedPublicDir,
      });
      throw new ValidationError("Invalid folder path: Path traversal detected");
    }

    const resolvedFilePath = path.resolve(filePath);
    if (!resolvedFilePath.startsWith(resolvedFolderPath)) {
      logger.warn("Path traversal attempt in file path", {
        filePath: resolvedFilePath,
        folderPath: resolvedFolderPath,
      });
      throw new ValidationError("Invalid file path: Path traversal detected");
    }

    // Create directories
    fs.mkdirSync(path.dirname(tempInput), { recursive: true, mode: 0o755 });
    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o755 });

    logger.info("Starting video upload", {
      folder,
      file,
      expectedFrames,
      maxFileSize: MAX_FILE_SIZE,
    });

    // Set up SSE headers
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no"); // Disable nginx buffering

    let receivedBytes = 0;
    const writeStream = createWriteStream(tempInput);

    // Handle data upload with size limit
    req.on("data", (chunk: Buffer) => {
      receivedBytes += chunk.length;

      if (receivedBytes > MAX_FILE_SIZE) {
        logger.warn("File size exceeded maximum limit", {
          receivedBytes,
          maxFileSize: MAX_FILE_SIZE,
        });

        writeStream.destroy();
        req.destroy();

        if (!res.headersSent) {
          res.statusCode = 413;
          res.end();
        }
        return;
      }
    });

    // Pipe request to temp file
    req.pipe(writeStream);

    // Wait for upload to complete
    await new Promise<void>((resolve, reject) => {
      writeStream.on("finish", resolve);
      writeStream.on("error", reject);
    });

    logger.info("Video upload complete, starting conversion", {
      receivedBytes,
      tempInput,
      output: filePath,
    });

    // Convert video
    await convertVideo({
      input: tempInput,
      output: filePath,
      onProgress: ({ filename, framesEncoded, progress }) => {
        const payload = makeStreamPayload({
          message: {
            type: "converting-progress",
            payload: {
              progress,
              framesConverted: framesEncoded,
              filename,
            },
          },
        });
        res.write(payload);
      },
      signal: undefined,
      expectedFrames,
    });

    logger.info("Video conversion complete, ensuring Whisper");

    // Ensure Whisper is installed
    await ensureWhisper({
      onInstall: () => {
        res.write(
          makeStreamPayload({
            message: {
              type: "install-whisper-progress",
              payload: {},
            },
          }),
        );
      },
      onModelProgressInPercent: (progress) => {
        res.write(
          makeStreamPayload({
            message: {
              type: "downloading-whisper-model-progress",
              payload: {
                progressInPercent: progress,
              },
            },
          }),
        );
      },
    });

    logger.info("Starting transcription", { folder, file });

    // Transcribe video
    await transcribeVideo({
      endDateAsString,
      folder,
      publicDir,
      onProgress: ({ filename, progressInPercent: progress }) => {
        const payload = makeStreamPayload({
          message: {
            type: "transcribing-progress",
            payload: {
              filename,
              progress,
            },
          },
        });
        res.write(payload);
      },
      signal: null,
    });

    logger.info("Video processing complete", {
      folder,
      file,
      totalBytes: receivedBytes,
    });

    res.statusCode = 200;
    res.end();

    // Cleanup temp file
    cleanupTempFile(tempInput, logger);
  } catch (e) {
    const error = e as Error;

    logger.error("Video upload error", {
      error: error.message,
      stack: config.isDevelopment ? error.stack : undefined,
    });

    // Cleanup temp file on error
    if (tempInput) {
      cleanupTempFile(tempInput, logger);
    }

    if (!res.headersSent) {
      const statusCode = error instanceof ValidationError ? 400 : 500;
      res.statusCode = statusCode;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          success: false,
          error: "Upload failed",
          message:
            config.isProduction && statusCode === 500
              ? "Internal server error"
              : error.message,
        }),
      );
    } else {
      res.end();
    }
  }
};

const cleanupTempFile = (
  tempPath: string,
  logger: ReturnType<typeof getLogger>,
): void => {
  try {
    if (fs.existsSync(tempPath)) {
      fs.unlinkSync(tempPath);
      logger.debug("Cleaned up temp file", { tempPath });
    }
  } catch (cleanupError) {
    logger.warn("Failed to cleanup temp file", {
      tempPath,
      error: (cleanupError as Error).message,
    });
  }
};

export default handleVideoUpload;
