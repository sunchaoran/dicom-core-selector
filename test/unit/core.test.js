"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { extractCoreDicomSeries, normalizeOptions, readRecord } = require("../../src");
const { datasetOutputRoot } = require("../../src/io/output-layout");
const { createDicomFile, createImplicitVrDicomFile } = require("../../test-utils/dicom-fixture");

const TEST_DATASET_FIELDS = {
  patientName: "ZHONG^YUE^YING",
  patientId: "P12345",
  patientBirthDate: "19630210",
  patientSex: "F",
  studyDate: "20250910",
  studyTime: "145906",
  seriesDate: "20250910",
  seriesTime: "145956",
  contentDate: "20250910",
  contentTime: "150106",
  studyInstanceUID: "1.2.3.0",
};

function createWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dicom-core-selector-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    input: path.join(root, "input"),
    output: path.join(root, "output"),
  };
}

function writeStudyDataset(inputDir) {
  createDicomFile(path.join(inputDir, "study", "I0001"), {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "5",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-182.6",
    rows: 512,
    columns: 512,
  });
  createDicomFile(path.join(inputDir, "study", "I0002"), {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B70f",
    sliceThickness: "1.0",
    convolutionKernel: "B70f",
    seriesInstanceUID: "1.2.3.4",
    seriesNumber: "4",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-182.4",
    rows: 512,
    columns: 512,
  });
  createDicomFile(path.join(inputDir, "study", "I0003"), {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  5.0  B30f",
    sliceThickness: "5.0",
    convolutionKernel: "B30f",
    seriesInstanceUID: "1.2.3.2",
    seriesNumber: "2",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-182.0",
    rows: 512,
    columns: 512,
  });
  fs.mkdirSync(path.join(inputDir, "notes"), { recursive: true });
  fs.writeFileSync(path.join(inputDir, "notes", "README.txt"), "not a dicom file", "utf8");
}

function expectedDatasetContext(overrides = {}) {
  return {
    ...TEST_DATASET_FIELDS,
    studyDescription: "CT Chest Abd PS",
    ...overrides,
  };
}

test("normalizeOptions resolves paths and normalizes list values", () => {
  const excludeKeywords = ["topogram", "protocol"];
  const primaryKernels = ["b70f", "b30f"];

  const normalized = normalizeOptions({
    src: "input/IMAGE",
    dst: "./output",
    maxSliceThicknessMm: "0.8",
    excludeKeywords,
    primaryKernels,
    dryRun: 1,
    overwrite: 0,
  });

  excludeKeywords.push("mutated-later");
  primaryKernels[0] = "changed";

  assert.equal(path.isAbsolute(normalized.src), true);
  assert.equal(path.isAbsolute(normalized.dst), true);
  assert.equal(normalized.maxSliceThicknessMm, 0.8);
  assert.deepEqual(normalized.excludeKeywords, ["topogram", "protocol"]);
  assert.deepEqual(normalized.primaryKernels, ["B70F", "B30F"]);
  assert.equal(normalized.dryRun, true);
  assert.equal(normalized.overwrite, false);
});

test("readRecord parses a minimal DICOM Part 10 file", (t) => {
  const { input } = createWorkspace(t);
  const filePath = path.join(input, "IMAGE", "I0001");

  createDicomFile(filePath, {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "5",
    instanceNumber: "17",
    imagePositionPatient: "0\\0\\-182.6",
    rows: 512,
    columns: 512,
  });

  assert.deepEqual(readRecord(filePath), {
    path: filePath,
    patientName: "ZHONG^YUE^YING",
    patientId: "P12345",
    patientBirthDate: "19630210",
    patientSex: "F",
    studyDate: "20250910",
    studyTime: "145906",
    seriesDate: "20250910",
    seriesTime: "145956",
    contentDate: "20250910",
    contentTime: "150106",
    modality: "CT",
    studyInstanceUID: "1.2.3.0",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "5",
    instanceNumber: "17",
    imagePositionPatient: "0\\0\\-182.6",
    rows: 512,
    columns: 512,
  });
});

test("readRecord parses implicit-VR DICOM files after undefined-length sequences", (t) => {
  const { input } = createWorkspace(t);
  const filePath = path.join(input, "IMAGE", "I0001");

  createImplicitVrDicomFile(filePath, {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "WHOLE BODY",
    seriesDescription: "CT_Body",
    includeReferencedStudySequence: true,
    sliceThickness: "2.500000",
    convolutionKernel: "STANDARD",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "3",
    instanceNumber: "17",
    imagePositionPatient: "0\\0\\-285.000",
    rows: 512,
    columns: 512,
  });

  assert.deepEqual(readRecord(filePath), {
    path: filePath,
    patientName: "ZHONG^YUE^YING",
    patientId: "P12345",
    patientBirthDate: "19630210",
    patientSex: "F",
    studyDate: "20250910",
    studyTime: "145906",
    seriesDate: "20250910",
    seriesTime: "145956",
    contentDate: "20250910",
    contentTime: "150106",
    modality: "CT",
    studyInstanceUID: "1.2.3.0",
    studyDescription: "WHOLE BODY",
    seriesDescription: "CT_Body",
    sliceThickness: "2.500000",
    convolutionKernel: "STANDARD",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "3",
    instanceNumber: "17",
    imagePositionPatient: "0\\0\\-285.000",
    rows: 512,
    columns: 512,
  });
});

test("extractCoreDicomSeries retains implicit-VR CT series after sequence-heavy headers", (t) => {
  const { input, output } = createWorkspace(t);
  const imageDir = path.join(input, "IMAGE");

  createImplicitVrDicomFile(path.join(imageDir, "I0001"), {
    ...TEST_DATASET_FIELDS,
    modality: "CT",
    studyDescription: "WHOLE BODY",
    seriesDescription: "CT_Body",
    includeReferencedStudySequence: true,
    sliceThickness: "1.0",
    convolutionKernel: "STANDARD",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "3",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-285.000",
    rows: 512,
    columns: 512,
  });

  const result = extractCoreDicomSeries({
    src: imageDir,
    dst: output,
    dryRun: true,
  });

  assert.equal(result.scannedFileCount, 1);
  assert.equal(result.retained.length, 1);
  assert.equal(result.retained[0].seriesDescription, "CT_Body");
  assert.equal(result.retained[0].sliceThickness, "1.0");
  assert.equal(result.retained[0].role, "primary");
  assert.equal(result.datasetContext.patientName, "ZHONG^YUE^YING");
  assert.equal(
    result.outputRoot,
    datasetOutputRoot(output, {
      ...TEST_DATASET_FIELDS,
      studyDescription: "WHOLE BODY",
    })
  );
});

test("extractCoreDicomSeries returns retained and excluded series in dry-run mode", (t) => {
  const { input, output } = createWorkspace(t);
  writeStudyDataset(path.join(input, "IMAGE"));

  const result = extractCoreDicomSeries({
    src: path.join(input, "IMAGE"),
    dst: output,
    dryRun: true,
  });

  assert.equal(result.scannedFileCount, 3);
  assert.deepEqual(result.retained.map((series) => series.seriesNumber), ["5", "4"]);
  assert.deepEqual(result.retained.map((series) => series.role), ["primary", "auxiliary"]);
  assert.deepEqual(
    result.excluded.map((series) => [series.seriesNumber, series.exclusionReason]),
    [["2", "slice thickness 5 mm > 1.25 mm"]]
  );
  assert.equal(fs.existsSync(output), false);
  assert.equal(result.datasetContext.studyTime, "145906");
});

test("extractCoreDicomSeries copies retained files and writes reports", (t) => {
  const { input, output } = createWorkspace(t);
  writeStudyDataset(path.join(input, "IMAGE"));

  const result = extractCoreDicomSeries({
    src: path.join(input, "IMAGE"),
    dst: output,
  });

  const datasetRoot = datasetOutputRoot(output, expectedDatasetContext());

  assert.equal(result.retained.length, 2);
  assert.equal(result.outputRoot, datasetRoot);
  assert.equal(fs.existsSync(path.join(datasetRoot, "dicom", "primary", "S5_CT_1.0mm_B30f", "I0001")), true);
  assert.equal(fs.existsSync(path.join(datasetRoot, "dicom", "auxiliary", "S4_CT_1.0mm_B70f", "I0002")), true);
  assert.equal(fs.existsSync(path.join(datasetRoot, "reports", "SELECTION_REPORT.md")), true);
  assert.equal(fs.existsSync(path.join(datasetRoot, "reports", "series_summary.json")), true);

  const report = fs.readFileSync(path.join(datasetRoot, "reports", "SELECTION_REPORT.md"), "utf8");
  assert.match(report, /PatientName: `ZHONG\^YUE\^YING`/);
  assert.match(report, /StudyTime: `145906`/);
  assert.match(report, /dicom\/primary\/S5_CT_1\.0mm_B30f/);
  assert.match(report, /slice thickness 5 mm > 1\.25 mm/);

  const summary = JSON.parse(fs.readFileSync(path.join(datasetRoot, "reports", "series_summary.json"), "utf8"));
  assert.equal(summary.retained.length, 2);
  assert.equal(summary.patientName, "ZHONG^YUE^YING");
  assert.equal(summary.studyDate, "20250910");
  assert.equal(summary.outputRoot, datasetRoot);
  assert.equal(summary.retained[0].role, "primary");
  assert.equal(summary.retained[0].outputDirName, "S5_CT_1.0mm_B30f");
  assert.equal(summary.retained[0].outputRelativeDir, path.join("dicom", "primary", "S5_CT_1.0mm_B30f"));
  assert.equal(summary.retained[0].patientName, "ZHONG^YUE^YING");
  assert.equal(summary.excluded[0].seriesNumber, "2");
});

test("extractCoreDicomSeries fails when no DICOM Part 10 files are found", (t) => {
  const { input, output } = createWorkspace(t);
  fs.mkdirSync(path.join(input, "IMAGE"), { recursive: true });
  fs.writeFileSync(path.join(input, "IMAGE", "README.txt"), "plain text", "utf8");

  assert.throws(
    () =>
      extractCoreDicomSeries({
        src: path.join(input, "IMAGE"),
        dst: output,
        dryRun: true,
      }),
    /No DICOM Part 10 files found\./
  );
});
