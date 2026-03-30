"use strict";

const { parseZ, safeInt } = require("../utils/values");

function buildSeries(records) {
  const seriesMap = new Map();

  for (const record of records) {
    const fallbackKey = [
      record.modality || "",
      record.studyDescription || "",
      record.seriesNumber || "",
      record.seriesDescription || "",
      record.sliceThickness || "",
      record.convolutionKernel || "",
    ].join("|");
    const key =
      String(record.modality || "").toUpperCase() === "CT"
        ? record.seriesInstanceUID || fallbackKey
        : fallbackKey;

    if (!seriesMap.has(key)) {
      seriesMap.set(key, {
        key,
        modality: String(record.modality || ""),
        studyDescription: String(record.studyDescription || ""),
        seriesDescription: String(record.seriesDescription || ""),
        sliceThickness: String(record.sliceThickness || ""),
        convolutionKernel: String(record.convolutionKernel || ""),
        seriesInstanceUID: String(record.seriesInstanceUID || ""),
        seriesNumber: String(record.seriesNumber || ""),
        rows: Number.isInteger(record.rows) ? record.rows : null,
        columns: Number.isInteger(record.columns) ? record.columns : null,
        files: [],
        zPositions: [],
        role: "",
        exclusionReason: "",
      });
    }

    const series = seriesMap.get(key);
    series.files.push(record.path);

    const zPosition = parseZ(record.imagePositionPatient);
    if (zPosition !== null) {
      series.zPositions.push(zPosition);
    }
  }

  return [...seriesMap.values()].sort((left, right) => safeInt(left.seriesNumber) - safeInt(right.seriesNumber));
}

module.exports = {
  buildSeries,
};
