// src/utils/logger.ts
import pino from "pino";
import path from "path";
import fs from "fs";

const logDir = process.env.LOG_DIR || "./logs";

const isProd = process.env.NODE_ENV === "production";
const isServerlessRuntime =
  process.env.VERCEL === "1" ||
  Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME) ||
  Boolean(process.env.LAMBDA_TASK_ROOT);

function createLogger() {
  const options: pino.LoggerOptions = {
    level: process.env.LOG_LEVEL || "info",
    formatters: {
      level: (label) => {
        return { level: label.toUpperCase() };
      },
      bindings: (bindings) => {
        return { pid: bindings.pid, host: bindings.hostname };
      },
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  if (isProd) {
    if (isServerlessRuntime) {
      return pino(options);
    }

    if (!fs.existsSync(logDir)) {
      fs.mkdirSync(logDir, { recursive: true });
    }

    return pino(
      options,
      pino.multistream([
        {
          stream: pino.destination(path.join(logDir, "error.log")),
          level: "error",
        },
        {
          stream: pino.destination(path.join(logDir, "app.log")),
          level: "info",
        },
      ]),
    );
  }

  // In dev mode, try to use pino-pretty as a writable stream (not transport)
  try {
    const pretty = require("pino-pretty")({
      colorize: true,
      translateTime: "SYS:standard",
      ignore: "pid,hostname",
    });
    return pino(options, pretty);
  } catch {
    // Fallback to plain pino if pino-pretty isn't available
    return pino(options);
  }
}

export const logger = createLogger();
