"use strict";

const fs = require("fs");
const { fileRange, folderName, seriesToJson } = require("../utils/series");
const { reportsDir, retainedSeriesRelativeDir, selectionReportPath, seriesSummaryPath } = require("./output-layout");

function writeReport(dst, retained, excluded, settings) {
  fs.mkdirSync(reportsDir(dst), { recursive: true });
  const context = settings.datasetContext || {};

  const reportLines = [
    "# Selection Report",
    "",
    `- Source: \`${settings.src}\``,
    `- Output dataset: \`${settings.outputRoot || dst}\``,
    `- Max thin-slice threshold: \`${settings.maxSliceThicknessMm} mm\``,
    `- Dry run: \`${settings.dryRun}\``,
    `- PatientName: \`${context.patientName || "unknown"}\``,
    `- PatientId: \`${context.patientId || "unknown"}\``,
    `- PatientBirthDate: \`${context.patientBirthDate || "unknown"}\``,
    `- StudyDate: \`${context.studyDate || "unknown"}\``,
    `- StudyTime: \`${context.studyTime || "unknown"}\``,
    `- StudyDescription: \`${context.studyDescription || "unknown"}\``,
    "",
    "## Retained Series",
    "",
  ];

  if (retained.length > 0) {
    for (const series of retained) {
      reportLines.push(`### ${retainedSeriesRelativeDir(series)}`);
      reportLines.push("");
      reportLines.push(`- OutputDir: \`${retainedSeriesRelativeDir(series)}\``);
      reportLines.push(`- Role: \`${series.role}\``);
      reportLines.push(`- SeriesNumber: \`${series.seriesNumber}\``);
      reportLines.push(`- Modality: \`${series.modality}\``);
      reportLines.push(`- SeriesDescription: \`${series.seriesDescription}\``);
      reportLines.push(`- SliceThickness: \`${series.sliceThickness}\``);
      reportLines.push(`- Kernel: \`${series.convolutionKernel}\``);
      reportLines.push(`- Count: \`${series.files.length}\``);
      reportLines.push(`- File range: \`${formatFileRange(series.files)}\``);
      reportLines.push("");
    }
  } else {
    reportLines.push("No retained series.", "");
  }

  reportLines.push("## Excluded Series", "");
  if (excluded.length > 0) {
    for (const series of excluded) {
      reportLines.push(
        `- Series \`${series.seriesNumber || "?"}\` | ${series.modality || "?"} | ` +
          `${series.seriesDescription || "n/a"}`
      );
      reportLines.push(`  reason: \`${series.exclusionReason}\``);
    }
  } else {
    reportLines.push("No excluded series.");
  }
  reportLines.push("");

  fs.writeFileSync(selectionReportPath(dst), reportLines.join("\n"), "utf8");

  const payload = {
    source: settings.src,
    outputRoot: settings.outputRoot || dst,
    outputRelativeRoot: settings.outputRelativeRoot || "",
    maxSliceThicknessMm: settings.maxSliceThicknessMm,
    patientName: context.patientName || "",
    patientId: context.patientId || "",
    patientBirthDate: context.patientBirthDate || "",
    patientSex: context.patientSex || "",
    studyDate: context.studyDate || "",
    studyTime: context.studyTime || "",
    seriesDate: context.seriesDate || "",
    seriesTime: context.seriesTime || "",
    contentDate: context.contentDate || "",
    contentTime: context.contentTime || "",
    studyInstanceUID: context.studyInstanceUID || "",
    studyDescription: context.studyDescription || "",
    retained: retained.map((series) => ({
      ...seriesToJson(series),
      outputDirName: folderName(series),
      outputRelativeDir: retainedSeriesRelativeDir(series),
    })),
    excluded: excluded.map(seriesToJson),
  };
  fs.writeFileSync(seriesSummaryPath(dst), JSON.stringify(payload, null, 2), "utf8");
}

function formatFileRange(files) {
  const range = fileRange(files);
  if (!range) {
    return "n/a";
  }
  return `${range[0]} -> ${range[1]}`;
}

module.exports = {
  writeReport,
};
