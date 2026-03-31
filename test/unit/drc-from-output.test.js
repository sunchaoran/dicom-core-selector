"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { createObservedDrcFromOutput, selectRetainedSeries } = require("../../src/drc/from-output");
const { writeObservedSourceDicomSeries, writeObservedTemplate } = require("../../test-utils/observed-drc-fixture");

function createWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drc-from-output-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    output: path.join(root, "output"),
    template: path.join(root, "template"),
  };
}

function datasetRoot(outputRoot) {
  return path.join(
    outputRoot,
    "patients",
    "ZHONG_YUE_YING_PID_45629553_DOB_19630210",
    "20260102_110203_Chest_Study"
  );
}

function writeOutputSummary(root) {
  const resolvedRoot = datasetRoot(root);
  fs.mkdirSync(resolvedRoot, { recursive: true });
  const payload = {
    source: "/tmp/input/IMAGE",
    outputRoot: resolvedRoot,
    outputRelativeRoot: path.join(
      "patients",
      "ZHONG_YUE_YING_PID_45629553_DOB_19630210",
      "20260102_110203_Chest_Study"
    ),
    maxSliceThicknessMm: 1.25,
    patientName: "ZHONG^YUE^YING",
    patientId: "45629553",
    patientBirthDate: "19630210",
    patientSex: "F",
    studyDate: "20260102",
    studyTime: "110203",
    seriesDate: "20260102",
    seriesTime: "111111",
    contentDate: "20260103",
    contentTime: "121212",
    studyInstanceUID: "1.2.3.study",
    studyDescription: "Chest Study",
    retained: [
      {
        patientName: "ZHONG^YUE^YING",
        patientId: "45629553",
        patientBirthDate: "19630210",
        patientSex: "F",
        studyDate: "20260102",
        studyTime: "110203",
        seriesDate: "20260102",
        seriesTime: "111111",
        contentDate: "20260103",
        contentTime: "121212",
        studyInstanceUID: "1.2.3.study",
        seriesNumber: "5",
        seriesInstanceUID: "1.2.3.primary",
        modality: "CT",
        studyDescription: "Chest Study",
        seriesDescription: "Thin B30f",
        sliceThickness: "1.0",
        convolutionKernel: "B30f",
        rows: 512,
        columns: 512,
        count: 3,
        fileRange: ["I0001", "I0003"],
        zRange: [-181, -179],
        role: "primary",
        outputDirName: "S5_CT_1.0mm_B30f",
        outputRelativeDir: path.join("dicom", "primary", "S5_CT_1.0mm_B30f"),
        exclusionReason: "",
      },
      {
        patientName: "ZHONG^YUE^YING",
        patientId: "45629553",
        patientBirthDate: "19630210",
        patientSex: "F",
        studyDate: "20260102",
        studyTime: "110203",
        seriesDate: "20260102",
        seriesTime: "111111",
        contentDate: "20260103",
        contentTime: "121314",
        studyInstanceUID: "1.2.3.study",
        seriesNumber: "4",
        seriesInstanceUID: "1.2.3.aux",
        modality: "CT",
        studyDescription: "Chest Study",
        seriesDescription: "Thin B70f",
        sliceThickness: "1.0",
        convolutionKernel: "B70f",
        rows: 512,
        columns: 512,
        count: 3,
        fileRange: ["I0001", "I0003"],
        zRange: [-181, -179],
        role: "auxiliary",
        outputDirName: "S4_CT_1.0mm_B70f",
        outputRelativeDir: path.join("dicom", "auxiliary", "S4_CT_1.0mm_B70f"),
        exclusionReason: "",
      },
    ],
    excluded: [],
  };
  fs.mkdirSync(path.join(resolvedRoot, "reports"), { recursive: true });
  fs.writeFileSync(
    path.join(resolvedRoot, "reports", "series_summary.json"),
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf8"
  );
}

test("selectRetainedSeries defaults to primary and accepts folder override", () => {
  const summary = {
    retained: [
      {
        seriesNumber: "5",
        modality: "CT",
        sliceThickness: "1.0",
        convolutionKernel: "B30f",
        role: "primary",
        outputDirName: "S5_CT_1.0mm_B30f",
        outputRelativeDir: path.join("dicom", "primary", "S5_CT_1.0mm_B30f"),
      },
      {
        seriesNumber: "4",
        modality: "CT",
        sliceThickness: "1.0",
        convolutionKernel: "B70f",
        role: "auxiliary",
        outputDirName: "S4_CT_1.0mm_B70f",
        outputRelativeDir: path.join("dicom", "auxiliary", "S4_CT_1.0mm_B70f"),
      },
    ],
  };

  const primary = selectRetainedSeries(summary, {});
  assert.equal(primary.selectedFolder, "S5_CT_1.0mm_B30f");

  const auxiliary = selectRetainedSeries(summary, {
    seriesFolder: "S4_CT_1.0mm_B70f",
  });
  assert.equal(auxiliary.selectedSeries.seriesNumber, "4");
});

test("createObservedDrcFromOutput picks the retained output series and packs a candidate drc", (t) => {
  const { output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeOutputSummary(output);
  writeObservedSourceDicomSeries(path.join(datasetRoot(output), "dicom", "primary", "S5_CT_1.0mm_B30f"));

  const result = createObservedDrcFromOutput({
    outputRoot: output,
    template,
    selectionMode: "truncate",
  });

  assert.equal(result.selectedFolder, "S5_CT_1.0mm_B30f");
  assert.equal(fs.existsSync(result.packed.outputPath), true);
  assert.equal(result.outputRoot, datasetRoot(output));
  assert.equal(
    result.packed.outputPath,
    path.join(datasetRoot(output), "artifacts", "drc_candidates", "S5_CT_1.0mm_B30f.drc")
  );
  assert.equal(
    result.replacement.root,
    path.join(datasetRoot(output), "artifacts", "drc_candidates", "S5_CT_1.0mm_B30f_unpack")
  );

  const dicomXml = fs.readFileSync(
    path.join(result.replacement.root, "DICOM", "DICOM.xml"),
    "utf8"
  );
  assert.match(dicomXml, /<FullName>ZHONG YUE YING<\/FullName>/);
  assert.match(dicomXml, /<ImageNumber>1<\/ImageNumber>/);
  assert.match(dicomXml, /<ImageNumber>2<\/ImageNumber>/);
});

test("createObservedDrcFromOutput auto-numbers default outputs on repeated runs", (t) => {
  const { output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeOutputSummary(output);
  writeObservedSourceDicomSeries(path.join(datasetRoot(output), "dicom", "primary", "S5_CT_1.0mm_B30f"));

  const first = createObservedDrcFromOutput({
    outputRoot: output,
    template,
  });
  const second = createObservedDrcFromOutput({
    outputRoot: output,
    template,
  });

  assert.equal(path.basename(first.packed.outputPath), "S5_CT_1.0mm_B30f.drc");
  assert.equal(path.basename(second.packed.outputPath), "S5_CT_1.0mm_B30f-2.drc");
});

test("createObservedDrcFromOutput can strip segmentation references", (t) => {
  const { output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeOutputSummary(output);
  writeObservedSourceDicomSeries(path.join(datasetRoot(output), "dicom", "primary", "S5_CT_1.0mm_B30f"));

  const result = createObservedDrcFromOutput({
    outputRoot: output,
    template,
    stripSegmentation: true,
  });

  const projectXml = fs.readFileSync(path.join(result.replacement.root, "project.xml"), "utf8");
  assert.doesNotMatch(projectXml, /<segmentation path=/);
  assert.doesNotMatch(projectXml, /<segments_display_order /);
});

test("createObservedDrcFromOutput can build a template-pixel candidate", (t) => {
  const { output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeOutputSummary(output);
  writeObservedSourceDicomSeries(path.join(datasetRoot(output), "dicom", "primary", "S5_CT_1.0mm_B30f"));

  const result = createObservedDrcFromOutput({
    outputRoot: output,
    template,
    mode: "template-pixels",
  });

  assert.equal(result.mode, "template-pixels");
  assert.equal(fs.existsSync(result.packed.outputPath), true);
  assert.equal(
    fs.existsSync(path.join(result.replacement.root, "_drc", "candidate-template-pixels.json")),
    true
  );
});

test("createObservedDrcFromOutput can refresh dates in template-pixel mode", (t) => {
  const { output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeOutputSummary(output);
  writeObservedSourceDicomSeries(path.join(datasetRoot(output), "dicom", "primary", "S5_CT_1.0mm_B30f"));

  const result = createObservedDrcFromOutput({
    outputRoot: output,
    template,
    mode: "template-pixels",
    refreshDates: true,
  });

  const projectXml = fs.readFileSync(path.join(result.replacement.root, "project.xml"), "utf8");
  assert.match(projectXml, /date="2026\.01\.02 11:02:03"/);

  const report = JSON.parse(
    fs.readFileSync(path.join(result.replacement.root, "_drc", "candidate-template-pixels.json"), "utf8")
  );
  assert.equal(report.refreshDates, true);
});
