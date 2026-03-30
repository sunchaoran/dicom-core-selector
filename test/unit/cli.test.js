"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { parseArgs } = require("../../src/cli/parse-args");

test("parseArgs reads required paths and flags", () => {
  const parsed = parseArgs([
    "--src",
    "input",
    "--dst",
    "output",
    "--dry-run",
    "--max-slice-thickness-mm",
    "0.8",
    "--primary-kernels",
    "B31f",
    "B30f",
  ]);

  assert.equal(parsed.help, false);
  assert.equal(parsed.args.src, "input");
  assert.equal(parsed.args.dst, "output");
  assert.equal(parsed.args.dryRun, true);
  assert.equal(parsed.args.maxSliceThicknessMm, 0.8);
  assert.deepEqual(parsed.args.primaryKernels, ["B31F", "B30F"]);
});

test("parseArgs returns help mode", () => {
  const parsed = parseArgs(["--help"]);

  assert.equal(parsed.help, true);
});
