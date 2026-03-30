"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildSeries, classifySeries } = require("../../src");
const { folderName } = require("../../src/utils/series");
const { parseFloatValue, parseZ } = require("../../src/utils/values");

test("buildSeries groups non-CT records by fallback metadata", () => {
  const summaries = buildSeries([
    {
      path: "/tmp/I0000817",
      modality: "SR",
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
      modality: "SR",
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

test("folderName adds auxiliary series suffix", () => {
  const name = folderName({
    sliceThickness: "1.0",
    convolutionKernel: "B70f",
    role: "auxiliary",
    seriesNumber: "4",
  });

  assert.equal(name, "CT_1.0mm_B70f_auxiliary_S4");
});

test("parse helpers handle DICOM-style text values", () => {
  assert.equal(parseFloatValue("1.25"), 1.25);
  assert.equal(parseFloatValue(""), null);
  assert.equal(parseZ("0\\0\\-182.6"), -182.6);
  assert.equal(parseZ("not-a-position"), null);
});
