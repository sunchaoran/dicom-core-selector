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

test("parseArgs accepts auto-import without src", () => {
  const parsed = parseArgs(["--auto-import", "--dst", "output", "--dry-run"]);

  assert.equal(parsed.help, false);
  assert.equal(parsed.args.autoImport, true);
  assert.equal(parsed.args.src, "");
  assert.equal(parsed.args.dst, "output");
  assert.equal(parsed.args.dryRun, true);
});

test("parseArgs ignores script separator token", () => {
  const parsed = parseArgs(["--", "--src", "input", "--dst", "output", "--dry-run"]);

  assert.equal(parsed.help, false);
  assert.equal(parsed.args.src, "input");
  assert.equal(parsed.args.dst, "output");
  assert.equal(parsed.args.dryRun, true);
});

test("parseArgs returns help mode", () => {
  const parsed = parseArgs(["--help"]);

  assert.equal(parsed.help, true);
});

test("parseArgs reads exclude keyword lists until the next flag", () => {
  const parsed = parseArgs([
    "--src",
    "input",
    "--dst",
    "output",
    "--exclude-keywords",
    "topogram",
    "dose report",
    "--overwrite",
  ]);

  assert.deepEqual(parsed.args.excludeKeywords, ["topogram", "dose report"]);
  assert.equal(parsed.args.overwrite, true);
});

test("parseArgs rejects invalid numeric values", () => {
  assert.throws(
    () =>
      parseArgs([
        "--src",
        "input",
        "--dst",
        "output",
        "--max-slice-thickness-mm",
        "not-a-number",
      ]),
    /Invalid value for --max-slice-thickness-mm/
  );
});

test("parseArgs rejects missing required flag values", () => {
  assert.throws(() => parseArgs(["--src", "--dst", "output"]), /Missing value for --src/);
});

test("parseArgs rejects src combined with auto-import", () => {
  assert.throws(
    () => parseArgs(["--src", "input", "--auto-import", "--dst", "output"]),
    /Do not combine --src with --auto-import/
  );
});
