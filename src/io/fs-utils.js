"use strict";

const fs = require("fs");
const path = require("path");
const { retainedSeriesAbsoluteDir } = require("./output-layout");

function ensureSourceExists(src) {
  if (!fs.existsSync(src)) {
    throw new Error(`Source directory does not exist: ${src}`);
  }
}

function ensureDestination(dst, overwrite, dryRun) {
  if (dryRun) {
    return;
  }
  if (!fs.existsSync(dst)) {
    fs.mkdirSync(dst, { recursive: true });
    return;
  }
  const entries = fs.readdirSync(dst);
  if (!overwrite && entries.length > 0) {
    throw new Error(`Destination already exists and is not empty: ${dst}`);
  }
}

function* scanFiles(rootDir) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      yield* scanFiles(fullPath);
    } else if (entry.isFile()) {
      yield fullPath;
    }
  }
}

function copyRetainedSeries(dst, retained) {
  for (const series of retained) {
    const targetDir = retainedSeriesAbsoluteDir(dst, series);
    fs.mkdirSync(targetDir, { recursive: true });
    for (const filePath of series.files) {
      fs.copyFileSync(filePath, path.join(targetDir, path.basename(filePath)));
    }
  }
}

module.exports = {
  copyRetainedSeries,
  ensureDestination,
  ensureSourceExists,
  scanFiles,
};
