"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { extractCoreDicomSeries } = require("../../src");
const { listMountedDatasets } = require("../../src/io/auto-import");
const { createDicomFile } = require("../../test-utils/dicom-fixture");

function createWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dicom-core-selector-auto-import-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    importRoot: path.join(root, "input", "imports"),
    output: path.join(root, "output"),
    volumesRoot: path.join(root, "volumes"),
  };
}

function writeMountedVolume(rootDir, volumeName = "SMARTPUB") {
  const volumeDir = path.join(rootDir, volumeName);
  fs.mkdirSync(path.join(volumeDir, "IMAGE"), { recursive: true });
  fs.writeFileSync(path.join(volumeDir, "DICOMDIR"), "dicomdir content", "utf8");
  fs.writeFileSync(path.join(volumeDir, "AUTORUN.EXE"), "viewer", "utf8");

  createDicomFile(path.join(volumeDir, "IMAGE", "I0001"), {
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
  createDicomFile(path.join(volumeDir, "IMAGE", "I0002"), {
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

  return volumeDir;
}

function writePatientTreeMountedVolume(rootDir, volumeName = "Untitled UDF Volume") {
  const volumeDir = path.join(rootDir, volumeName);
  fs.mkdirSync(path.join(volumeDir, "COMMON"), { recursive: true });
  fs.mkdirSync(path.join(volumeDir, "RA64"), { recursive: true });
  fs.mkdirSync(path.join(volumeDir, "PAT00001", "STD00001", "SER00001"), { recursive: true });
  fs.mkdirSync(path.join(volumeDir, "PAT00001", "STD00001", "SER00002"), { recursive: true });
  fs.writeFileSync(path.join(volumeDir, "DICOMDIR"), "dicomdir content", "utf8");
  fs.writeFileSync(path.join(volumeDir, "RA64", "viewer64.exe"), "viewer", "utf8");
  fs.writeFileSync(path.join(volumeDir, "COMMON", "logo.jpg"), "logo", "utf8");

  createDicomFile(path.join(volumeDir, "PAT00001", "STD00001", "SER00001", "IMG00001"), {
    modality: "CT",
    studyDescription: "PTCT",
    seriesDescription: "CT_Body",
    sliceThickness: "1.25",
    convolutionKernel: "STANDARD",
    seriesInstanceUID: "1.2.3.10",
    seriesNumber: "1",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-285",
    rows: 512,
    columns: 512,
  });
  createDicomFile(path.join(volumeDir, "PAT00001", "STD00001", "SER00002", "IMG00001"), {
    modality: "PT",
    studyDescription: "PTCT",
    seriesDescription: "PET WB",
    sliceThickness: "3.27",
    convolutionKernel: "NONE",
    seriesInstanceUID: "1.2.3.11",
    seriesNumber: "2",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-285",
    rows: 256,
    columns: 256,
  });

  return volumeDir;
}

test("listMountedDatasets finds mounted volumes with DICOMDIR and IMAGE", (t) => {
  const { volumesRoot } = createWorkspace(t);
  writeMountedVolume(volumesRoot, "SMARTPUB");

  const datasets = listMountedDatasets(volumesRoot);

  assert.equal(datasets.length, 1);
  assert.equal(datasets[0].volumeName, "SMARTPUB");
  assert.equal(path.basename(datasets[0].imageDir), "IMAGE");
});

test("listMountedDatasets finds mounted volumes with DICOMDIR and PAT/STD/SER trees", (t) => {
  const { volumesRoot } = createWorkspace(t);
  const volumeDir = writePatientTreeMountedVolume(volumesRoot);

  const datasets = listMountedDatasets(volumesRoot);

  assert.equal(datasets.length, 1);
  assert.equal(datasets[0].layoutId, "patient-series-tree");
  assert.deepEqual(datasets[0].dataRelativePaths, ["PAT00001"]);
  assert.equal(datasets[0].scanRoot, volumeDir);
});

test("extractCoreDicomSeries auto-imports only DICOM data into a timestamped input directory", (t) => {
  const { importRoot, output, volumesRoot } = createWorkspace(t);
  writeMountedVolume(volumesRoot, "SMARTPUB");
  const events = [];

  const result = extractCoreDicomSeries({
    autoImport: true,
    dst: output,
    dryRun: true,
    importRoot,
    now: new Date("2026-03-30T13:14:15.000Z"),
    onProgress: (event) => events.push(event),
    volumesRoot,
  });

  assert.equal(result.importInfo.reused, false);
  assert.equal(result.scannedFileCount, 2);
  assert.match(path.basename(result.importInfo.importedRoot), /^SMARTPUB-20260330-\d{6}$/);
  assert.equal(fs.existsSync(path.join(result.importInfo.importedRoot, "DICOMDIR")), true);
  assert.equal(fs.existsSync(path.join(result.importInfo.importedRoot, "IMAGE", "I0001")), true);
  assert.equal(fs.existsSync(path.join(result.importInfo.importedRoot, "AUTORUN.EXE")), false);
  assert.equal(result.importInfo.scanRoot, path.join(result.importInfo.importedRoot, "IMAGE"));
  assert.equal(fs.existsSync(result.importInfo.logPath), true);
  assert.equal(result.settings.src, path.join(result.importInfo.importedRoot, "IMAGE"));
  assert.equal(events.some((event) => event.phase === "copy-import"), true);
  assert.equal(events.some((event) => event.phase === "scan"), true);
});

test("extractCoreDicomSeries auto-imports patient-tree media without copying bundled viewers", (t) => {
  const { importRoot, output, volumesRoot } = createWorkspace(t);
  writePatientTreeMountedVolume(volumesRoot, "Untitled UDF Volume");
  const events = [];

  const result = extractCoreDicomSeries({
    autoImport: true,
    dst: output,
    dryRun: true,
    importRoot,
    now: new Date("2026-03-30T13:14:15.000Z"),
    onProgress: (event) => events.push(event),
    preferredVolumeName: "Untitled UDF Volume",
    volumesRoot,
  });

  assert.equal(result.importInfo.reused, false);
  assert.equal(result.importInfo.layoutId, "patient-series-tree");
  assert.equal(result.scannedFileCount, 2);
  assert.equal(result.retained.length, 1);
  assert.equal(result.retained[0].modality, "CT");
  assert.equal(result.excluded.length, 1);
  assert.match(path.basename(result.importInfo.importedRoot), /^Untitled-UDF-Volume-20260330-\d{6}$/);
  assert.equal(
    fs.existsSync(path.join(result.importInfo.importedRoot, "PAT00001", "STD00001", "SER00001", "IMG00001")),
    true
  );
  assert.equal(fs.existsSync(path.join(result.importInfo.importedRoot, "RA64", "viewer64.exe")), false);
  assert.equal(fs.existsSync(path.join(result.importInfo.importedRoot, "COMMON", "logo.jpg")), false);
  assert.equal(result.importInfo.scanRoot, result.importInfo.importedRoot);
  assert.equal(result.settings.src, result.importInfo.importedRoot);
  assert.equal(events.some((event) => event.phase === "copy-import"), true);
});

test("extractCoreDicomSeries reuses an existing auto-import when the mounted media matches", (t) => {
  const { importRoot, output, volumesRoot } = createWorkspace(t);
  writeMountedVolume(volumesRoot, "SMARTPUB");

  const first = extractCoreDicomSeries({
    autoImport: true,
    dst: output,
    dryRun: true,
    importRoot,
    now: new Date("2026-03-30T13:14:15.000Z"),
    volumesRoot,
  });

  const second = extractCoreDicomSeries({
    autoImport: true,
    dst: output,
    dryRun: true,
    importRoot,
    now: new Date("2026-03-30T13:14:45.000Z"),
    volumesRoot,
  });

  assert.equal(first.importInfo.reused, false);
  assert.equal(second.importInfo.reused, true);
  assert.equal(second.importInfo.importedRoot, first.importInfo.importedRoot);
  assert.deepEqual(fs.readdirSync(importRoot).sort(), [path.basename(first.importInfo.importedRoot), "logs"]);
});
