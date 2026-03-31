"use strict";

const path = require("path");
const { sanitizeName } = require("./values");

function folderName(series) {
  const seriesNumber = series.seriesNumber ? `S${sanitizeName(series.seriesNumber)}` : "Sunknown";
  const modality = sanitizeName(series.modality || "unknown");
  const thickness = `${sanitizeName(series.sliceThickness || "unknown")}mm`;
  const kernel = sanitizeName(series.convolutionKernel || "unknown");
  return `${seriesNumber}_${modality}_${thickness}_${kernel}`;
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
    patientName: series.patientName,
    patientId: series.patientId,
    patientBirthDate: series.patientBirthDate,
    patientSex: series.patientSex,
    studyDate: series.studyDate,
    studyTime: series.studyTime,
    seriesDate: series.seriesDate,
    seriesTime: series.seriesTime,
    contentDate: series.contentDate,
    contentTime: series.contentTime,
    studyInstanceUID: series.studyInstanceUID,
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
