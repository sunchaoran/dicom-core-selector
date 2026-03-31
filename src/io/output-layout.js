"use strict";

const path = require("path");
const { folderName } = require("../utils/series");
const { sanitizeName } = require("../utils/values");

const OUTPUT_PATIENTS_DIR = "patients";
const OUTPUT_DICOM_DIR = "dicom";
const OUTPUT_REPORTS_DIR = "reports";
const OUTPUT_ARTIFACTS_DIR = "artifacts";
const OUTPUT_DRC_CANDIDATES_DIR = path.join(OUTPUT_ARTIFACTS_DIR, "drc_candidates");

function deriveDatasetContext(records) {
  return {
    patientName: firstNonEmpty(records, "patientName"),
    patientId: firstNonEmpty(records, "patientId"),
    patientBirthDate: firstNonEmpty(records, "patientBirthDate"),
    patientSex: firstNonEmpty(records, "patientSex"),
    studyDate: firstNonEmpty(records, "studyDate", "seriesDate", "contentDate"),
    studyTime: firstNonEmpty(records, "studyTime", "seriesTime", "contentTime"),
    seriesDate: firstNonEmpty(records, "seriesDate"),
    seriesTime: firstNonEmpty(records, "seriesTime"),
    contentDate: firstNonEmpty(records, "contentDate"),
    contentTime: firstNonEmpty(records, "contentTime"),
    studyInstanceUID: firstNonEmpty(records, "studyInstanceUID"),
    studyDescription: firstNonEmpty(records, "studyDescription"),
  };
}

function patientFolderName(context) {
  const parts = [];
  if (context.patientName) {
    parts.push(context.patientName);
  }
  if (context.patientId) {
    parts.push(`PID_${context.patientId}`);
  }
  if (context.patientBirthDate) {
    parts.push(`DOB_${context.patientBirthDate}`);
  }
  return sanitizeName(parts.join("_") || "unknown_patient");
}

function studyFolderName(context) {
  const date = context.studyDate || context.seriesDate || context.contentDate || "unknown_date";
  const time = context.studyTime || context.seriesTime || context.contentTime || "unknown_time";
  const description = context.studyDescription || "unknown_study";
  const parts = [date, time, description];
  if (!context.studyDate && !context.studyTime && context.studyInstanceUID) {
    parts.push(`SUID_${context.studyInstanceUID}`);
  }
  return sanitizeName(parts.join("_"));
}

function datasetRelativeDir(context) {
  return path.join(OUTPUT_PATIENTS_DIR, patientFolderName(context), studyFolderName(context));
}

function datasetOutputRoot(outputRoot, context) {
  return path.join(outputRoot, datasetRelativeDir(context));
}

function retainedRoleDir(series) {
  return sanitizeName(series.role || "retained");
}

function retainedSeriesRelativeDir(series) {
  return path.join(OUTPUT_DICOM_DIR, retainedRoleDir(series), folderName(series));
}

function retainedSeriesAbsoluteDir(outputRoot, series) {
  return path.join(outputRoot, retainedSeriesRelativeDir(series));
}

function reportsDir(outputRoot) {
  return path.join(outputRoot, OUTPUT_REPORTS_DIR);
}

function selectionReportPath(outputRoot) {
  return path.join(reportsDir(outputRoot), "SELECTION_REPORT.md");
}

function seriesSummaryPath(outputRoot) {
  return path.join(reportsDir(outputRoot), "series_summary.json");
}

function drcCandidatesRoot(outputRoot) {
  return path.join(outputRoot, OUTPUT_DRC_CANDIDATES_DIR);
}

function firstNonEmpty(records, ...fieldNames) {
  for (const record of records) {
    for (const fieldName of fieldNames) {
      const value = String(record[fieldName] || "").trim();
      if (value) {
        return value;
      }
    }
  }
  return "";
}

module.exports = {
  OUTPUT_ARTIFACTS_DIR,
  OUTPUT_DICOM_DIR,
  OUTPUT_DRC_CANDIDATES_DIR,
  OUTPUT_PATIENTS_DIR,
  OUTPUT_REPORTS_DIR,
  datasetOutputRoot,
  datasetRelativeDir,
  deriveDatasetContext,
  drcCandidatesRoot,
  patientFolderName,
  reportsDir,
  retainedRoleDir,
  retainedSeriesAbsoluteDir,
  retainedSeriesRelativeDir,
  selectionReportPath,
  seriesSummaryPath,
  studyFolderName,
};
