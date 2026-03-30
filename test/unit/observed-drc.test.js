"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { replaceObservedDrcDicom } = require("../../src/drc/observed-format");
const { writeObservedSourceDicomSeries, writeObservedTemplate } = require("../../test-utils/observed-drc-fixture");

function createWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "observed-drc-"));
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    template: path.join(root, "template"),
    source: path.join(root, "source"),
    candidate: path.join(root, "candidate"),
  };
}

test("replaceObservedDrcDicom copies selected DICOM files and rebuilds DICOM.xml", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(source);

  const result = replaceObservedDrcDicom({
    template,
    dicomSrc: source,
    dst: candidate,
    selectionMode: "truncate",
    startIndex: 1,
    projectName: "candidate-test.drc",
  });

  assert.equal(result.selectedDicomCount, 2);
  assert.equal(result.templateDicomCount, 2);
  assert.equal(result.sourceDicomCount, 3);
  assert.equal(result.truncated, true);

  const selectedSecond = fs.readFileSync(path.join(source, "b.dcm"));
  const selectedThird = fs.readFileSync(path.join(source, "c.dcm"));
  assert.deepEqual(fs.readFileSync(path.join(candidate, "template-series", "slot1.dcm")), selectedSecond);
  assert.deepEqual(fs.readFileSync(path.join(candidate, "template-series", "slot2.dcm")), selectedThird);

  const projectXml = fs.readFileSync(path.join(candidate, "project.xml"), "utf8");
  assert.match(projectXml, /<project name="candidate-test\.drc"/);

  const dicomXml = fs.readFileSync(path.join(candidate, "DICOM", "DICOM.xml"), "utf8");
  assert.match(dicomXml, /<FullName>ZHONG YUE YING<\/FullName>/);
  assert.match(dicomXml, /<PID>45629553<\/PID>/);
  assert.match(dicomXml, /<Study UID="1\.2\.3\.study">/);
  assert.match(dicomXml, /<Series UID="template-series">/);
  assert.match(dicomXml, /<Path>\/template-series\/slot1\.dcm<\/Path>/);
  assert.match(dicomXml, /<Path>\/template-series\/slot2\.dcm<\/Path>/);
  assert.match(dicomXml, /<ImageNumber>2<\/ImageNumber>/);
  assert.match(dicomXml, /<ImageNumber>3<\/ImageNumber>/);

  const report = JSON.parse(fs.readFileSync(path.join(candidate, "_drc", "candidate-dicom-replacement.json"), "utf8"));
  assert.equal(report.selectionMode, "truncate");
  assert.equal(report.startIndex, 1);
  assert.equal(report.selectedSourceFiles.length, 2);
  assert.equal(report.selectedSourceFiles[0].templatePath, "template-series/slot1.dcm");
});

test("replaceObservedDrcDicom rejects exact mode count mismatches", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(source);

  assert.throws(
    () =>
      replaceObservedDrcDicom({
        template,
        dicomSrc: source,
        dst: candidate,
        selectionMode: "exact",
      }),
    /Expected exactly 2 source DICOM files, found 3/
  );
});
