"use strict";

const fs = require("fs");
const path = require("path");

const {
  drcCandidatesRoot,
  seriesSummaryPath,
} = require("../io/output-layout");
const {
  packObservedDrc,
  replaceObservedDrcDicom,
  replaceObservedDrcTemplatePixels,
} = require("./observed-format");

const DEFAULT_REPO_ROOT = path.resolve(__dirname, "../..");
const DEFAULT_OUTPUT_ROOT = path.join(DEFAULT_REPO_ROOT, "output");
const DEFAULT_OBSERVED_TEMPLATE_ROOT = path.join(DEFAULT_REPO_ROOT, "tmp_extract", "node_unpack_v3");

function readOutputSummary(outputRoot) {
  const resolved = resolveSummaryLocation(outputRoot);
  if (!fs.existsSync(resolved.summaryPath)) {
    throw new Error(`Missing output summary: ${resolved.summaryPath}`);
  }

  const summary = JSON.parse(fs.readFileSync(resolved.summaryPath, "utf8"));
  if (!Array.isArray(summary.retained)) {
    throw new Error(`Invalid output summary: retained series missing in ${resolved.summaryPath}`);
  }
  for (const series of summary.retained) {
    if (!series.outputDirName || !series.outputRelativeDir) {
      throw new Error(`Invalid output summary: retained series output paths missing in ${resolved.summaryPath}`);
    }
  }

  return {
    outputRoot: resolved.outputRoot,
    summaryPath: resolved.summaryPath,
    summary,
  };
}

function selectRetainedSeries(summary, options = {}) {
  const retained = Array.isArray(summary.retained) ? summary.retained : [];
  if (retained.length === 0) {
    throw new Error("No retained series found in output summary.");
  }

  const role = options.role || "primary";
  const seriesNumber = options.seriesNumber || "";
  const seriesFolder = options.seriesFolder || "";

  if (seriesFolder && seriesNumber) {
    throw new Error("Use either seriesFolder or seriesNumber, not both.");
  }

  let selected = null;
  if (seriesFolder) {
    selected =
      retained.find((series) => series.outputDirName === seriesFolder || series.outputRelativeDir === seriesFolder) || null;
    if (!selected) {
      const knownFolders = retained.map((series) => series.outputDirName || series.outputRelativeDir || "?").join(", ");
      throw new Error(`Retained folder not found: ${seriesFolder}. Known retained folders: ${knownFolders}`);
    }
  } else if (seriesNumber) {
    selected = retained.find((series) => String(series.seriesNumber) === String(seriesNumber)) || null;
    if (!selected) {
      const knownSeriesNumbers = retained.map((series) => series.seriesNumber).join(", ");
      throw new Error(`Retained seriesNumber not found: ${seriesNumber}. Known retained series: ${knownSeriesNumbers}`);
    }
  } else {
    // Match the extractor's intended downstream workflow: if the caller does not
    // choose explicitly, prefer the retained primary series from output.
    selected = retained.find((series) => series.role === role) || null;
    if (!selected) {
      throw new Error(`No retained series with role=${role} found in output summary.`);
    }
  }

  return {
    selectedSeries: selected,
    selectedFolder: selected.outputDirName,
    selectedRelativeDir: selected.outputRelativeDir,
  };
}

function buildDefaultCandidatePaths(outputRoot, selectedFolder) {
  const candidatesRoot = drcCandidatesRoot(outputRoot);
  return {
    candidatesRoot,
    unpackDir: path.join(candidatesRoot, `${selectedFolder}_unpack`),
    drcFile: path.join(candidatesRoot, `${selectedFolder}.drc`),
  };
}

function resolveCandidatePaths(outputRoot, selectedFolder, dst, out) {
  const defaults = buildDefaultCandidatePaths(outputRoot, selectedFolder);
  if (dst || out) {
    return {
      unpackDir: path.resolve(dst || defaults.unpackDir),
      drcFile: path.resolve(out || defaults.drcFile),
    };
  }

  if (!fs.existsSync(defaults.unpackDir) && !fs.existsSync(defaults.drcFile)) {
    return defaults;
  }

  // Default runs should be repeatable without manual cleanup, so when the first
  // candidate path already exists we allocate the next numbered sibling instead.
  for (let index = 2; ; index += 1) {
    const unpackDir = path.join(defaults.candidatesRoot, `${selectedFolder}-${index}_unpack`);
    const drcFile = path.join(defaults.candidatesRoot, `${selectedFolder}-${index}.drc`);
    if (!fs.existsSync(unpackDir) && !fs.existsSync(drcFile)) {
      return { unpackDir, drcFile };
    }
  }
}

function resolveSummaryLocation(outputRoot) {
  const resolvedOutputRoot = path.resolve(outputRoot);
  const directSummaryPath = seriesSummaryPath(resolvedOutputRoot);
  if (fs.existsSync(directSummaryPath)) {
    return {
      outputRoot: resolvedOutputRoot,
      summaryPath: directSummaryPath,
    };
  }

  const nestedSummaryPaths = findNestedSummaryPaths(resolvedOutputRoot);
  if (nestedSummaryPaths.length === 1) {
    const summaryPath = nestedSummaryPaths[0];
    return {
      outputRoot: path.dirname(path.dirname(summaryPath)),
      summaryPath,
    };
  }
  if (nestedSummaryPaths.length > 1) {
    throw new Error(
      `Multiple output summaries found under ${resolvedOutputRoot}; point --output-root at one dataset directory.`
    );
  }

  return {
    outputRoot: resolvedOutputRoot,
    summaryPath: directSummaryPath,
  };
}

function findNestedSummaryPaths(root) {
  if (!fs.existsSync(root)) {
    return [];
  }

  const matches = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      matches.push(...findNestedSummaryPaths(fullPath));
      continue;
    }
    if (entry.isFile() && entry.name === "series_summary.json" && path.basename(path.dirname(fullPath)) === "reports") {
      matches.push(fullPath);
    }
  }
  return matches;
}

function createObservedDrcFromOutput({
  outputRoot,
  template,
  role = "primary",
  seriesNumber = "",
  seriesFolder = "",
  mode = "replace-dicom",
  selectionMode = "truncate",
  startIndex = 0,
  stripSegmentation = false,
  refreshDates = false,
  dst = "",
  out = "",
  projectName = "",
}) {
  const summaryInfo = readOutputSummary(outputRoot);
  const templateRoot = path.resolve(template);
  if (!fs.existsSync(templateRoot)) {
    throw new Error(`Missing unpacked DRC template: ${templateRoot}`);
  }

  const { selectedSeries, selectedFolder, selectedRelativeDir } = selectRetainedSeries(summaryInfo.summary, {
    role,
    seriesNumber,
    seriesFolder,
  });
  // We intentionally derive the DICOM directory from series_summary.json
  // instead of scanning output heuristically. That keeps the DRC step anchored to the
  // exact retained series that the extractor chose earlier.
  if (!selectedRelativeDir) {
    throw new Error(`Selected retained series is missing outputRelativeDir in ${summaryInfo.summaryPath}`);
  }
  const dicomSrc = path.join(summaryInfo.outputRoot, selectedRelativeDir);
  if (!fs.existsSync(dicomSrc)) {
    throw new Error(`Selected retained series directory is missing: ${dicomSrc}`);
  }

  const candidatePaths = resolveCandidatePaths(summaryInfo.outputRoot, selectedFolder, dst, out);
  const unpackDir = candidatePaths.unpackDir;
  const drcFile = candidatePaths.drcFile;
  const resolvedProjectName = projectName || path.basename(drcFile);

  const replacement =
    mode === "template-pixels"
      ? replaceObservedDrcTemplatePixels({
          template: templateRoot,
          dicomSrc,
          dst: unpackDir,
          selectionMode,
          startIndex,
          refreshDates,
        })
      : replaceObservedDrcDicom({
          template: templateRoot,
          dicomSrc,
          dst: unpackDir,
          selectionMode,
          startIndex,
          projectName: resolvedProjectName,
          stripSegmentation,
        });
  const packed = packObservedDrc({
    src: unpackDir,
    out: drcFile,
  });

  return {
    outputRoot: summaryInfo.outputRoot,
    summaryPath: summaryInfo.summaryPath,
    templateRoot,
    mode,
    selectedSeries,
    selectedFolder,
    dicomSrc,
    replacement,
    packed,
  };
}

module.exports = {
  DEFAULT_OBSERVED_TEMPLATE_ROOT,
  DEFAULT_OUTPUT_ROOT,
  buildDefaultCandidatePaths,
  createObservedDrcFromOutput,
  findNestedSummaryPaths,
  readOutputSummary,
  resolveCandidatePaths,
  resolveSummaryLocation,
  selectRetainedSeries,
};
