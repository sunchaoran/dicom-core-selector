"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { executeDrcPipeline } = require("../../src/cli/drc-pipeline");
const { parseDrcPipelineArgs } = require("../../src/cli/parse-drc-pipeline-args");
const { writeObservedSourceDicomSeries, writeObservedTemplate } = require("../../test-utils/observed-drc-fixture");

function createWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "drc-pipeline-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    input: path.join(root, "input"),
    output: path.join(root, "output"),
    template: path.join(root, "template"),
  };
}

test("parseDrcPipelineArgs splits extract args from drc args", () => {
  const parsed = parseDrcPipelineArgs([
    "--src",
    "input",
    "--dst",
    "output",
    "--overwrite",
    "--template",
    "template",
    "--series-number",
    "4",
    "--selection-mode",
    "exact",
    "--start",
    "12",
    "--strip-segmentation",
    "--drc-out",
    "candidate.drc",
  ]);

  assert.equal(parsed.help, false);
  assert.equal(parsed.extractArgs.src, "input");
  assert.equal(parsed.extractArgs.dst, "output");
  assert.equal(parsed.extractArgs.overwrite, true);
  assert.equal(parsed.drcArgs.template, "template");
  assert.equal(parsed.drcArgs.seriesNumber, "4");
  assert.equal(parsed.drcArgs.selectionMode, "exact");
  assert.equal(parsed.drcArgs.startIndex, 12);
  assert.equal(parsed.drcArgs.stripSegmentation, true);
  assert.equal(parsed.drcArgs.drcOut, "candidate.drc");
});

test("parseDrcPipelineArgs rejects invalid start values", () => {
  assert.throws(
    () =>
      parseDrcPipelineArgs([
        "--src",
        "input",
        "--dst",
        "output",
        "--start",
        "not-a-number",
      ]),
    /Invalid value for --start/
  );
});

test("executeDrcPipeline extracts retained output and builds a candidate drc", (t) => {
  const { input, output, template } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(path.join(input, "IMAGE"));

  const result = executeDrcPipeline({
    extractArgs: {
      src: path.join(input, "IMAGE"),
      dst: output,
      autoImport: false,
      maxSliceThicknessMm: 1.25,
      excludeKeywords: ["topogram", "scout", "localizer", "dose report", "protocol"],
      primaryKernels: ["B30F", "B31F", "B32F", "STANDARD", "SOFT"],
      dryRun: false,
      overwrite: false,
    },
    drcArgs: {
      template,
      selectionMode: "truncate",
      startIndex: 0,
      role: "primary",
      stripSegmentation: true,
    },
    onProgress: () => {},
  });

  const datasetRoot = path.join(
    output,
    "patients",
    "ZHONG_YUE_YING_PID_45629553_DOB_19630210",
    "20260102_110203_Chest_Study"
  );

  assert.equal(result.extractResult.retained.length, 1);
  assert.equal(result.extractResult.outputRoot, datasetRoot);
  assert.equal(result.drcResult.selectedFolder, "S7_CT_1.0mm_B30f");
  assert.equal(fs.existsSync(result.drcResult.packed.outputPath), true);
  assert.equal(
    result.drcResult.packed.outputPath,
    path.join(datasetRoot, "artifacts", "drc_candidates", "S7_CT_1.0mm_B30f.drc")
  );
  const projectXml = fs.readFileSync(path.join(result.drcResult.replacement.root, "project.xml"), "utf8");
  assert.doesNotMatch(projectXml, /<segmentation path=/);
});

test("executeDrcPipeline rejects dry-run mode", () => {
  assert.throws(
    () =>
      executeDrcPipeline({
        extractArgs: {
          src: "/tmp/input",
          dst: "/tmp/output",
          autoImport: false,
          maxSliceThicknessMm: 1.25,
          excludeKeywords: [],
          primaryKernels: [],
          dryRun: true,
          overwrite: false,
        },
        drcArgs: {},
        onProgress: () => {},
      }),
    /Cannot generate a DRC candidate in --dry-run mode/
  );
});
