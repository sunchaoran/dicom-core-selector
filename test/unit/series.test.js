"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildSeries, classifySeries } = require("../../src");
const { folderName } = require("../../src/utils/series");
const { parseFloatValue, parseZ } = require("../../src/utils/values");

function makeRecord(overrides = {}) {
  return {
    path: "/tmp/I0001",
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
    sliceThickness: "1",
    convolutionKernel: "B30f",
    seriesInstanceUID: "1.2.3.5",
    seriesNumber: "5",
    imagePositionPatient: "0\\0\\-182.6",
    rows: 512,
    columns: 512,
    ...overrides,
  };
}

function makeSeries(overrides = {}) {
  return {
    modality: "CT",
    seriesDescription: "Tho-Abd-Pel  1.0  B30f",
    sliceThickness: "1",
    convolutionKernel: "B30f",
    seriesNumber: "5",
    files: ["/tmp/a"],
    zPositions: [],
    role: "",
    exclusionReason: "",
    ...overrides,
  };
}

test("buildSeries groups non-CT records by fallback metadata", () => {
  const summaries = buildSeries([
    {
      path: "/tmp/I0000817",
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
      modality: "SR",
      studyInstanceUID: "1.2.3.0",
      studyDescription: "CT Chest Abd PS",
      seriesDescription: "Dose Report",
      sliceThickness: "",
      convolutionKernel: "",
      seriesInstanceUID: "",
      seriesNumber: "501",
      imagePositionPatient: "",
      rows: null,
      columns: null,
    },
    {
      path: "/tmp/I0000818",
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
      modality: "SR",
      studyInstanceUID: "1.2.3.0",
      studyDescription: "CT Chest Abd PS",
      seriesDescription: "Dose Report",
      sliceThickness: "",
      convolutionKernel: "",
      seriesInstanceUID: "",
      seriesNumber: "501",
      imagePositionPatient: "",
      rows: null,
      columns: null,
    },
  ]);

  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].files.length, 2);
  assert.equal(summaries[0].patientName, "ZHONG^YUE^YING");
  assert.equal(summaries[0].studyDate, "20250910");
});

test("buildSeries keeps CT records with different UIDs as separate series", () => {
  const summaries = buildSeries([
    makeRecord({
      path: "/tmp/I0001",
      seriesInstanceUID: "1.2.3.4",
      seriesNumber: "4",
      seriesDescription: "Tho-Abd-Pel  1.0  B70f",
      convolutionKernel: "B70f",
    }),
    makeRecord({
      path: "/tmp/I0002",
      seriesInstanceUID: "1.2.3.5",
      seriesNumber: "5",
      seriesDescription: "Tho-Abd-Pel  1.0  B30f",
      convolutionKernel: "B30f",
    }),
  ]);

  assert.equal(summaries.length, 2);
  assert.deepEqual(summaries.map((series) => series.seriesNumber), ["4", "5"]);
});

test("classifySeries prefers thin B30f as primary and retains thin B70f as auxiliary", () => {
  const { retained, excluded } = classifySeries(
    [
      {
        modality: "CT",
        seriesDescription: "Tho-Abd-Pel  1.0  B70f",
        sliceThickness: "1",
        convolutionKernel: "B70f",
        seriesNumber: "4",
        files: new Array(279).fill("/tmp/a"),
        role: "",
        exclusionReason: "",
      },
      {
        modality: "CT",
        seriesDescription: "Tho-Abd-Pel  1.0  B30f",
        sliceThickness: "1",
        convolutionKernel: "B30f",
        seriesNumber: "5",
        files: new Array(377).fill("/tmp/b"),
        role: "",
        exclusionReason: "",
      },
      {
        modality: "CT",
        seriesDescription: "Tho-Abd-Pel  5.0  B30f",
        sliceThickness: "5",
        convolutionKernel: "B30f",
        seriesNumber: "2",
        files: new Array(91).fill("/tmp/c"),
        role: "",
        exclusionReason: "",
      },
    ],
    1.25,
    ["topogram", "dose report", "protocol"],
    ["B30F", "B31F", "B32F", "STANDARD", "SOFT"]
  );

  assert.equal(retained.length, 2);
  assert.equal(retained[0].role, "primary");
  assert.equal(retained[0].seriesNumber, "5");
  assert.equal(retained[1].role, "auxiliary");
  assert.equal(retained[1].seriesNumber, "4");
  assert.equal(excluded.length, 1);
});

test("classifySeries excludes non-CT, keyword matches, and missing thickness", () => {
  const { retained, excluded } = classifySeries(
    [
      makeSeries({
        modality: "SR",
        seriesDescription: "Dose Report",
        sliceThickness: "",
        seriesNumber: "501",
      }),
      makeSeries({
        seriesDescription: "Topogram  0.6  T20s",
        sliceThickness: "0.6",
        seriesNumber: "1",
      }),
      makeSeries({
        seriesDescription: "Tho-Abd-Pel  thin",
        sliceThickness: "",
        seriesNumber: "6",
      }),
      makeSeries({
        seriesDescription: "Tho-Abd-Pel  1.0  B30f",
        sliceThickness: "1.0",
        seriesNumber: "5",
      }),
    ],
    1.25,
    ["topogram", "dose report", "protocol"],
    ["B30F"]
  );

  assert.deepEqual(retained.map((series) => series.seriesNumber), ["5"]);
  assert.deepEqual(
    excluded.map((series) => [series.seriesNumber, series.exclusionReason]),
    [
      ["501", "modality=SR"],
      ["1", "description keyword excluded"],
      ["6", "missing slice thickness"],
    ]
  );
});

test("classifySeries sorts by thickness, kernel rank, file count, then series number", () => {
  const { retained } = classifySeries(
    [
      makeSeries({
        seriesNumber: "7",
        seriesDescription: "Tho-Abd-Pel  1.0  B70f",
        sliceThickness: "1.0",
        convolutionKernel: "B70f",
        files: ["/tmp/7a", "/tmp/7b"],
      }),
      makeSeries({
        seriesNumber: "5",
        seriesDescription: "Tho-Abd-Pel  1.0  B30f",
        sliceThickness: "1.0",
        convolutionKernel: "B30f",
        files: ["/tmp/5a"],
      }),
      makeSeries({
        seriesNumber: "3",
        seriesDescription: "Tho-Abd-Pel  0.75  B70f",
        sliceThickness: "0.75",
        convolutionKernel: "B70f",
        files: ["/tmp/3a"],
      }),
      makeSeries({
        seriesNumber: "4",
        seriesDescription: "Tho-Abd-Pel  1.0  X1",
        sliceThickness: "1.0",
        convolutionKernel: "X1",
        files: ["/tmp/4a", "/tmp/4b", "/tmp/4c"],
      }),
      makeSeries({
        seriesNumber: "6",
        seriesDescription: "Tho-Abd-Pel  1.0  X1",
        sliceThickness: "1.0",
        convolutionKernel: "X1",
        files: ["/tmp/6a", "/tmp/6b"],
      }),
    ],
    1.25,
    [],
    ["B30F"]
  );

  assert.deepEqual(retained.map((series) => series.seriesNumber), ["3", "5", "4", "6", "7"]);
  assert.deepEqual(retained.map((series) => series.role), ["primary", "auxiliary", "auxiliary", "auxiliary", "auxiliary"]);
});

test("folderName builds the specific series directory name", () => {
  const name = folderName({
    modality: "CT",
    sliceThickness: "1.0",
    convolutionKernel: "B70f",
    role: "auxiliary",
    seriesNumber: "4",
  });

  assert.equal(name, "S4_CT_1.0mm_B70f");
});

test("parse helpers handle DICOM-style text values", () => {
  assert.equal(parseFloatValue("1.25"), 1.25);
  assert.equal(parseFloatValue(""), null);
  assert.equal(parseZ("0\\0\\-182.6"), -182.6);
  assert.equal(parseZ("not-a-position"), null);
});
