"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { fileRange, folderName, numericRange, seriesToJson } = require("../../src/utils/series");
const {
  parseFloatValue,
  safeInt,
  sanitizeName,
  trimBinary,
  trimBinaryString,
} = require("../../src/utils/values");

test("trimBinary and trimBinaryString remove trailing DICOM padding", () => {
  const payload = Buffer.from("B30f \u0000 ", "utf8");

  assert.equal(trimBinary(payload).toString("utf8"), "B30f");
  assert.equal(trimBinaryString(payload), "B30f");
});

test("sanitizeName and safeInt normalize utility values", () => {
  assert.equal(sanitizeName(" B70f / sharp "), "B70f_sharp");
  assert.equal(sanitizeName("   "), "unknown");
  assert.equal(safeInt("42"), 42);
  assert.equal(safeInt("not-a-number"), 1_000_000_000);
});

test("fileRange and numericRange derive sorted bounds", () => {
  assert.deepEqual(fileRange(["/tmp/z/I0003", "/tmp/a/I0001", "/tmp/x/I0002"]), ["I0001", "I0003"]);
  assert.equal(fileRange([]), null);
  assert.deepEqual(numericRange([5, -2, 8, 3]), [-2, 8]);
  assert.equal(numericRange([]), null);
});

test("seriesToJson summarizes a retained series", () => {
  const summary = seriesToJson({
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
    seriesNumber: "5",
    seriesInstanceUID: "1.2.3.5",
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
    rows: 512,
    columns: 512,
    files: ["/tmp/a/I0002", "/tmp/b/I0001"],
    zPositions: [-180.5, -182.6],
    role: "primary",
    exclusionReason: "",
  });

  assert.deepEqual(summary, {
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
    seriesNumber: "5",
    seriesInstanceUID: "1.2.3.5",
    modality: "CT",
    studyDescription: "CT Chest Abd PS",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
    rows: 512,
    columns: 512,
    count: 2,
    fileRange: ["I0001", "I0002"],
    zRange: [-182.6, -180.5],
    role: "primary",
    exclusionReason: "",
  });
});

test("folderName builds the specific leaf directory name", () => {
  const name = folderName({
    seriesNumber: "5",
    modality: "CT",
    sliceThickness: "1.0",
    convolutionKernel: "B30f / sharp",
  });

  assert.equal(name, "S5_CT_1.0mm_B30f_sharp");
});

test("parseFloatValue reads first DICOM numeric component", () => {
  assert.equal(parseFloatValue("1.0\\2.0"), 1.0);
  assert.equal(parseFloatValue(undefined), null);
});
