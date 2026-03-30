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

test("listMountedDatasets finds mounted volumes with DICOMDIR and IMAGE", (t) => {
  const { volumesRoot } = createWorkspace(t);
  writeMountedVolume(volumesRoot, "SMARTPUB");

  const datasets = listMountedDatasets(volumesRoot);

  assert.equal(datasets.length, 1);
  assert.equal(datasets[0].volumeName, "SMARTPUB");
  assert.equal(path.basename(datasets[0].imageDir), "IMAGE");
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
  assert.equal(fs.existsSync(result.importInfo.logPath), true);
  assert.equal(result.settings.src, path.join(result.importInfo.importedRoot, "IMAGE"));
  assert.equal(events.some((event) => event.phase === "copy-import"), true);
  assert.equal(events.some((event) => event.phase === "scan"), true);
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
