"use strict";

const path = require("path");
const { readRecord } = require("./dicom/read-record");
const { IMPORT_METADATA_FILE, resolveImportedDataset } = require("./io/auto-import");
const { copyRetainedSeries, ensureDestination, ensureSourceExists, scanFiles } = require("./io/fs-utils");
const { datasetOutputRoot, datasetRelativeDir, deriveDatasetContext } = require("./io/output-layout");
const { createRunReporter, reportProgress } = require("./io/run-reporter");
const { writeReport } = require("./io/report");
const { buildSeries } = require("./series/group-series");
const { classifySeries } = require("./series/classify-series");

const DEFAULT_EXCLUDE_KEYWORDS = ["topogram", "scout", "localizer", "dose report", "protocol"];
const DEFAULT_PRIMARY_KERNELS = ["B30F", "B31F", "B32F", "STANDARD", "SOFT"];

function extractCoreDicomSeries(options) {
  let settings = normalizeOptions(options);
  const reporter = createRunReporter(settings);

  reporter.report({
    phase: "prepare",
    message: `Preparing extraction into ${settings.dst}`,
  });
  ensureDestination(settings.dst, settings.overwrite, settings.dryRun);

  let importInfo = null;
  try {
    if (settings.autoImport) {
      importInfo = resolveImportedDataset(settings, reporter);
      settings = {
        ...settings,
        src: importInfo.scanRoot,
      };
    }

    ensureSourceExists(settings.src);
    reporter.report({
      phase: "scan",
      message: `Indexing source files under ${settings.src}`,
    });

    const sourceFiles = [...scanFiles(settings.src)]
      .filter((filePath) => !shouldSkipSourceFile(filePath))
      .sort((left, right) => left.localeCompare(right));
    const records = [];
    reportProgress(reporter, {
      phase: "scan",
      label: "Scanning DICOM files",
      current: 0,
      total: sourceFiles.length,
      unit: "files",
    });
    for (let index = 0; index < sourceFiles.length; index += 1) {
      const filePath = sourceFiles[index];
      const record = readRecord(filePath);
      if (record) {
        records.push(record);
      }
      reportProgress(reporter, {
        phase: "scan",
        label: "Scanning DICOM files",
        current: index + 1,
        total: sourceFiles.length,
        unit: "files",
      });
    }

    if (records.length === 0) {
      throw new Error("No DICOM Part 10 files found.");
    }

    const datasetContext = deriveDatasetContext(records);
    const outputRoot = datasetOutputRoot(settings.dst, datasetContext);
    const outputRelativeRoot = datasetRelativeDir(datasetContext);

    reporter.report({
      phase: "classify",
      message: `Classifying ${records.length} DICOM files into series`,
    });
    const summaries = buildSeries(records);
    const { retained, excluded } = classifySeries(
      summaries,
      settings.maxSliceThicknessMm,
      settings.excludeKeywords,
      settings.primaryKernels
    );

    if (!settings.dryRun) {
      copyRetainedSeries(outputRoot, retained);
      writeReport(outputRoot, retained, excluded, {
        ...settings,
        datasetContext,
        outputRelativeRoot,
        outputRoot,
      });
    }

    reporter.report({
      phase: "complete",
      message: `Completed selection with ${retained.length} retained and ${excluded.length} excluded series`,
    });

    if (importInfo) {
      importInfo = {
        ...importInfo,
        logPath: reporter.logPath,
      };
    }

    return {
      scannedFileCount: records.length,
      retained,
      excluded,
      importInfo,
      outputRoot,
      outputRelativeRoot,
      datasetContext,
      settings: {
        ...settings,
        datasetContext,
        outputRelativeRoot,
        outputRoot,
      },
    };
  } catch (error) {
    if (error instanceof Error && reporter.logPath) {
      error.runLogPath = reporter.logPath;
    }
    throw error;
  }
}

function shouldSkipSourceFile(filePath) {
  const baseName = path.basename(filePath);
  return baseName === "DICOMDIR" || baseName === IMPORT_METADATA_FILE;
}

function normalizeOptions(options) {
  if (!options || !options.dst || (!options.src && !options.autoImport)) {
    throw new Error("Either src or autoImport is required, and dst is required.");
  }
  if (options.autoImport && options.src) {
    throw new Error("Do not provide src when autoImport is enabled.");
  }

  return {
    src: options.src ? path.resolve(options.src) : "",
    dst: path.resolve(options.dst),
    maxSliceThicknessMm: Number(options.maxSliceThicknessMm ?? 1.25),
    excludeKeywords: [...(options.excludeKeywords ?? DEFAULT_EXCLUDE_KEYWORDS)],
    primaryKernels: [...(options.primaryKernels ?? DEFAULT_PRIMARY_KERNELS)].map((item) => String(item).toUpperCase()),
    autoImport: Boolean(options.autoImport),
    importRoot: path.resolve(options.importRoot ?? path.join("input", "imports")),
    now: options.now instanceof Date ? options.now : new Date(),
    onProgress: options.onProgress,
    preferredVolumeName: String(options.preferredVolumeName ?? "SMARTPUB"),
    dryRun: Boolean(options.dryRun),
    volumesRoot: options.volumesRoot ? path.resolve(options.volumesRoot) : "/Volumes",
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
