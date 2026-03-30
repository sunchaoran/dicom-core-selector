"use strict";

const path = require("path");
const { readRecord } = require("./dicom/read-record");
const { copyRetainedSeries, ensureDestination, ensureSourceExists, scanFiles } = require("./io/fs-utils");
const { writeReport } = require("./io/report");
const { buildSeries } = require("./series/group-series");
const { classifySeries } = require("./series/classify-series");

const DEFAULT_EXCLUDE_KEYWORDS = ["topogram", "scout", "localizer", "dose report", "protocol"];
const DEFAULT_PRIMARY_KERNELS = ["B30F", "B31F", "B32F", "STANDARD", "SOFT"];

function extractCoreDicomSeries(options) {
  const settings = normalizeOptions(options);
  ensureSourceExists(settings.src);
  ensureDestination(settings.dst, settings.overwrite, settings.dryRun);

  const records = [];
  for (const filePath of scanFiles(settings.src)) {
    const record = readRecord(filePath);
    if (record) {
      records.push(record);
    }
  }

  if (records.length === 0) {
    throw new Error("No DICOM Part 10 files found.");
  }

  const summaries = buildSeries(records);
  const { retained, excluded } = classifySeries(
    summaries,
    settings.maxSliceThicknessMm,
    settings.excludeKeywords,
    settings.primaryKernels
  );

  if (!settings.dryRun) {
    copyRetainedSeries(settings.dst, retained);
    writeReport(settings.dst, retained, excluded, settings);
  }

  return {
    scannedFileCount: records.length,
    retained,
    excluded,
    settings,
  };
}

function normalizeOptions(options) {
  if (!options || !options.src || !options.dst) {
    throw new Error("Both src and dst are required.");
  }

  return {
    src: path.resolve(options.src),
    dst: path.resolve(options.dst),
    maxSliceThicknessMm: Number(options.maxSliceThicknessMm ?? 1.25),
    excludeKeywords: [...(options.excludeKeywords ?? DEFAULT_EXCLUDE_KEYWORDS)],
    primaryKernels: [...(options.primaryKernels ?? DEFAULT_PRIMARY_KERNELS)].map((item) => String(item).toUpperCase()),
    dryRun: Boolean(options.dryRun),
    overwrite: Boolean(options.overwrite),
  };
}

module.exports = {
  DEFAULT_EXCLUDE_KEYWORDS,
  DEFAULT_PRIMARY_KERNELS,
  buildSeries,
  classifySeries,
  extractCoreDicomSeries,
  normalizeOptions,
  readRecord,
};
