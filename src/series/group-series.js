"use strict";

const { parseZ, safeInt } = require("../utils/values");

function buildSeries(records) {
  const seriesMap = new Map();

  for (const record of records) {
    const fallbackKey = [
      record.patientName || "",
      record.patientId || "",
      record.patientBirthDate || "",
      record.studyDate || "",
      record.studyTime || "",
      record.studyInstanceUID || "",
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
        patientName: String(record.patientName || ""),
        patientId: String(record.patientId || ""),
        patientBirthDate: String(record.patientBirthDate || ""),
        patientSex: String(record.patientSex || ""),
        studyDate: String(record.studyDate || ""),
        studyTime: String(record.studyTime || ""),
        seriesDate: String(record.seriesDate || ""),
        seriesTime: String(record.seriesTime || ""),
        contentDate: String(record.contentDate || ""),
        contentTime: String(record.contentTime || ""),
        modality: String(record.modality || ""),
        studyInstanceUID: String(record.studyInstanceUID || ""),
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
