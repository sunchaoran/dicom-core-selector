"use strict";

const fs = require("fs");
const path = require("path");
const { fileRange, folderName, seriesToJson } = require("../utils/series");

function writeReport(dst, retained, excluded, settings) {
  const reportLines = [
    "# Selection Report",
    "",
    `- Source: \`${settings.src}\``,
    `- Max thin-slice threshold: \`${settings.maxSliceThicknessMm} mm\``,
    `- Dry run: \`${settings.dryRun}\``,
    "",
    "## Retained Series",
    "",
  ];

  if (retained.length > 0) {
    for (const series of retained) {
      reportLines.push(`### ${folderName(series)}`);
      reportLines.push("");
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

  fs.writeFileSync(path.join(dst, "SELECTION_REPORT.md"), reportLines.join("\n"), "utf8");

  const payload = {
    source: settings.src,
    maxSliceThicknessMm: settings.maxSliceThicknessMm,
    retained: retained.map(seriesToJson),
    excluded: excluded.map(seriesToJson),
  };
  fs.writeFileSync(path.join(dst, "series_summary.json"), JSON.stringify(payload, null, 2), "utf8");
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
