"use strict";

function trimBinary(buffer) {
  let end = buffer.length;
  while (end > 0) {
    const value = buffer[end - 1];
    if (value === 0x00 || value === 0x20) {
      end -= 1;
      continue;
    }
    break;
  }
  return buffer.subarray(0, end);
}

function trimBinaryString(buffer) {
  return trimBinary(buffer).toString("utf8").trim();
}

function parseFloatValue(value) {
  if (value === null || value === undefined) {
    return null;
  }
  const text = String(value).trim();
  if (!text) {
    return null;
  }
  const numeric = Number(text.split("\\")[0]);
  return Number.isFinite(numeric) ? numeric : null;
}

function parseZ(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const text = String(value);
  if (!text.includes("\\")) {
    return null;
  }
  const numeric = Number(text.split("\\").at(-1));
  return Number.isFinite(numeric) ? numeric : null;
}

function safeInt(value) {
  const numeric = Number.parseInt(String(value), 10);
  return Number.isFinite(numeric) ? numeric : 1_000_000_000;
}

function sanitizeName(value) {
  const cleaned = String(value).trim().replace(/[^A-Za-z0-9._-]+/g, "_");
  return cleaned.replace(/^_+|_+$/g, "") || "unknown";
}

function formatNumber(value) {
  return String(value);
}

module.exports = {
  formatNumber,
  parseFloatValue,
  parseZ,
  safeInt,
  sanitizeName,
  trimBinary,
  trimBinaryString,
};
