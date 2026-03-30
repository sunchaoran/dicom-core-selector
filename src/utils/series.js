"use strict";

const path = require("path");
const { sanitizeName } = require("./values");

function folderName(series) {
  const thickness = series.sliceThickness || "unknown";
  const kernel = sanitizeName(series.convolutionKernel || "unknown");
  const role = series.role || "retained";
  const suffix = role !== "primary" && series.seriesNumber ? `_S${series.seriesNumber}` : "";
  return `CT_${thickness}mm_${kernel}_${role}${suffix}`;
}

function fileRange(files) {
  if (!files || files.length === 0) {
    return null;
  }
  const names = files.map((filePath) => path.basename(filePath)).sort();
  return [names[0], names[names.length - 1]];
}

function numericRange(values) {
  if (!values || values.length === 0) {
    return null;
  }
  return [Math.min(...values), Math.max(...values)];
}

function seriesToJson(series) {
  return {
    seriesNumber: series.seriesNumber,
    seriesInstanceUID: series.seriesInstanceUID,
    modality: series.modality,
    studyDescription: series.studyDescription,
    seriesDescription: series.seriesDescription,
    sliceThickness: series.sliceThickness,
    convolutionKernel: series.convolutionKernel,
    rows: series.rows,
    columns: series.columns,
    count: series.files.length,
    fileRange: fileRange(series.files),
    zRange: numericRange(series.zPositions),
    role: series.role,
    exclusionReason: series.exclusionReason,
  };
}

module.exports = {
  fileRange,
  folderName,
  numericRange,
  seriesToJson,
};
