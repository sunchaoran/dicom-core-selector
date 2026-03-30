"use strict";

const fs = require("fs");
const path = require("path");

function createRunReporter(options) {
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  const logPath = options.autoImport ? createLogPath(options.importRoot, options.now) : "";

  return {
    logPath,
    report(event) {
      const payload = {
        timestamp: new Date().toISOString(),
        ...event,
      };

      if (logPath) {
        fs.appendFileSync(logPath, `${JSON.stringify(payload)}\n`, "utf8");
      }
      if (onProgress) {
        onProgress(payload);
      }
    },
  };
}

function reportProgress(reporter, event) {
  const total = Number(event.total ?? 0);
  const current = Number(event.current ?? 0);
  if (!total || total < 0) {
    reporter.report(event);
    return;
  }

  const interval = Math.max(1, Math.floor(total / 100));
  if (current === 0 || current === 1 || current === total || current % interval === 0) {
    reporter.report(event);
  }
}

function createLogPath(importRoot, now) {
  const logDir = path.join(importRoot, "logs");
  fs.mkdirSync(logDir, { recursive: true });
  return path.join(logDir, `auto-import-${formatTimestamp(now)}.log.ndjson`);
}

function formatTimestamp(date) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

module.exports = {
  createRunReporter,
  reportProgress,
};
