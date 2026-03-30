"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const {
  replaceObservedDrcDicom,
  replaceObservedDrcTemplatePixels,
  stripObservedSegmentationReferences,
} = require("../../src/drc/observed-format");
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

function readSelectedDicomTags(filePath) {
  const data = fs.readFileSync(filePath);
  let offset = 132;
  let transferSyntax = "1.2.840.10008.1.2.1";
  const longVr = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);
  const result = {};

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }
    const vr = data.toString("ascii", offset + 4, offset + 6);
    const length = longVr.has(vr) ? data.readUInt32LE(offset + 8) : data.readUInt16LE(offset + 6);
    const valueStart = offset + (longVr.has(vr) ? 12 : 8);
    const tagKey = `${group.toString(16).padStart(4, "0")},${element.toString(16).padStart(4, "0")}`.toUpperCase();
    if (tagKey === "0002,0003") {
      result[tagKey] = trimValue(data.subarray(valueStart, valueStart + length));
    }
    if (group === 0x0002 && element === 0x0010) {
      transferSyntax = trimValue(data.subarray(valueStart, valueStart + length));
    }
    offset = valueStart + length;
  }

  assert.equal(transferSyntax, "1.2.840.10008.1.2.1");
  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group === 0x7fe0 && element === 0x0010) {
      break;
    }
    const vr = data.toString("ascii", offset + 4, offset + 6);
    const length = longVr.has(vr) ? data.readUInt32LE(offset + 8) : data.readUInt16LE(offset + 6);
    const valueStart = offset + (longVr.has(vr) ? 12 : 8);
    const tagKey = `${group.toString(16).padStart(4, "0")},${element.toString(16).padStart(4, "0")}`.toUpperCase();
    if (
      [
        "0002,0003",
        "0008,0018",
        "0008,0020",
        "0008,0021",
        "0008,0023",
        "0008,0030",
        "0008,0031",
        "0008,0033",
        "0020,000E",
      ].includes(tagKey)
    ) {
      result[tagKey] = trimValue(data.subarray(valueStart, valueStart + length));
    }
    offset = valueStart + length;
  }

  return result;
}

function trimValue(buffer) {
  let end = buffer.length;
  while (end > 0 && (buffer[end - 1] === 0x00 || buffer[end - 1] === 0x20)) {
    end -= 1;
  }
  return buffer.subarray(0, end).toString("utf8");
}

function readPixelData(filePath) {
  const data = fs.readFileSync(filePath);
  const longVr = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);
  let offset = 132;

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    if (group !== 0x0002) {
      break;
    }
    const vr = data.toString("ascii", offset + 4, offset + 6);
    const length = longVr.has(vr) ? data.readUInt32LE(offset + 8) : data.readUInt16LE(offset + 6);
    offset += (longVr.has(vr) ? 12 : 8) + length;
  }

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    const vr = data.toString("ascii", offset + 4, offset + 6);
    const length = longVr.has(vr) ? data.readUInt32LE(offset + 8) : data.readUInt16LE(offset + 6);
    const valueStart = offset + (longVr.has(vr) ? 12 : 8);
    if (group === 0x7fe0 && element === 0x0010) {
      return Buffer.from(data.subarray(valueStart, valueStart + length));
    }
    offset = valueStart + length;
  }

  throw new Error(`PixelData not found in ${filePath}`);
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
  assert.notDeepEqual(fs.readFileSync(path.join(candidate, "template-series", "slot1.dcm")), selectedSecond);
  assert.notDeepEqual(fs.readFileSync(path.join(candidate, "template-series", "slot2.dcm")), selectedThird);

  const slot1Tags = readSelectedDicomTags(path.join(candidate, "template-series", "slot1.dcm"));
  const slot2Tags = readSelectedDicomTags(path.join(candidate, "template-series", "slot2.dcm"));
  assert.equal(slot1Tags["0002,0003"], "slot1");
  assert.equal(slot1Tags["0008,0018"], "slot1");
  assert.equal(slot1Tags["0020,000E"], "template-series");
  assert.equal(slot2Tags["0002,0003"], "slot2");
  assert.equal(slot2Tags["0008,0018"], "slot2");
  assert.equal(slot2Tags["0020,000E"], "template-series");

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

test("replaceObservedDrcTemplatePixels preserves template slot sizes while replacing pixels", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(source);

  const beforeSlot1Size = fs.statSync(path.join(template, "template-series", "slot1.dcm")).size;
  const beforeSlot2Size = fs.statSync(path.join(template, "template-series", "slot2.dcm")).size;

  const result = replaceObservedDrcTemplatePixels({
    template,
    dicomSrc: source,
    dst: candidate,
    selectionMode: "truncate",
  });

  assert.equal(result.selectedDicomCount, 2);
  assert.equal(result.truncated, true);
  assert.equal(fs.statSync(path.join(candidate, "template-series", "slot1.dcm")).size, beforeSlot1Size);
  assert.equal(fs.statSync(path.join(candidate, "template-series", "slot2.dcm")).size, beforeSlot2Size);
  assert.deepEqual(readPixelData(path.join(candidate, "template-series", "slot1.dcm")), Buffer.from([0x28, 0x00]));
  assert.deepEqual(readPixelData(path.join(candidate, "template-series", "slot2.dcm")), Buffer.from([0x50, 0x00]));

  const report = JSON.parse(
    fs.readFileSync(path.join(candidate, "_drc", "candidate-template-pixels.json"), "utf8")
  );
  assert.equal(report.format, "vitaworks-observed-template-pixels-v1");
  assert.equal(report.selectedSourceFiles.length, 2);
});

test("replaceObservedDrcTemplatePixels can refresh fixed-length dates in place", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(source);

  const beforeSlot1Size = fs.statSync(path.join(template, "template-series", "slot1.dcm")).size;
  const beforeSlot2Size = fs.statSync(path.join(template, "template-series", "slot2.dcm")).size;

  replaceObservedDrcTemplatePixels({
    template,
    dicomSrc: source,
    dst: candidate,
    selectionMode: "truncate",
    refreshDates: true,
  });

  assert.equal(fs.statSync(path.join(candidate, "template-series", "slot1.dcm")).size, beforeSlot1Size);
  assert.equal(fs.statSync(path.join(candidate, "template-series", "slot2.dcm")).size, beforeSlot2Size);

  const projectXml = fs.readFileSync(path.join(candidate, "project.xml"), "utf8");
  assert.match(projectXml, /date="2026\.01\.02 11:02:03"/);

  const dicomXml = fs.readFileSync(path.join(candidate, "DICOM", "DICOM.xml"), "utf8");
  assert.match(dicomXml, /<Date>20260102<\/Date>/);
  assert.match(dicomXml, /<Time>110203<\/Time>/);
  assert.match(dicomXml, /<ImageDate>20260103<\/ImageDate>/);
  assert.match(dicomXml, /<ImageTime>121212<\/ImageTime>/);
  assert.match(dicomXml, /<ImageTime>121314<\/ImageTime>/);

  const slot1Tags = readSelectedDicomTags(path.join(candidate, "template-series", "slot1.dcm"));
  const slot2Tags = readSelectedDicomTags(path.join(candidate, "template-series", "slot2.dcm"));
  assert.equal(slot1Tags["0008,0020"], "20260102");
  assert.equal(slot1Tags["0008,0021"], "20260102");
  assert.equal(slot1Tags["0008,0023"], "20260103");
  assert.equal(slot1Tags["0008,0030"], "110203");
  assert.equal(slot1Tags["0008,0031"], "111111");
  assert.equal(slot1Tags["0008,0033"], "121212");
  assert.equal(slot2Tags["0008,0033"], "121314");

  const report = JSON.parse(
    fs.readFileSync(path.join(candidate, "_drc", "candidate-template-pixels.json"), "utf8")
  );
  assert.equal(report.format, "vitaworks-observed-template-pixels-v2");
  assert.equal(report.refreshDates, true);
});

test("stripObservedSegmentationReferences removes top-level segmentation links", () => {
  const projectXml = Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
      '<project name="template.drc" date="2026.03.02 15:10:04">\r\n' +
      '  <segmentation path="segmentation/template-series/project.xml" series_uid="template-series"/>\r\n' +
      '  <segments_display_order series_uid="template-series" number_within_series="0"/>\r\n' +
      '  <dicom path="DICOM/DICOM.xml"/>\r\n' +
      "</project>\r\n",
    "utf8"
  );

  const stripped = stripObservedSegmentationReferences(projectXml).toString("utf8");
  assert.doesNotMatch(stripped, /<segmentation path=/);
  assert.doesNotMatch(stripped, /<segments_display_order /);
  assert.match(stripped, /<dicom path="DICOM\/DICOM\.xml"\/>/);
});

test("replaceObservedDrcDicom can strip segmentation references from project.xml", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeObservedTemplate(template);
  writeObservedSourceDicomSeries(source);

  replaceObservedDrcDicom({
    template,
    dicomSrc: source,
    dst: candidate,
    selectionMode: "truncate",
    stripSegmentation: true,
  });

  const projectXml = fs.readFileSync(path.join(candidate, "project.xml"), "utf8");
  assert.doesNotMatch(projectXml, /<segmentation path=/);
  assert.doesNotMatch(projectXml, /<segments_display_order /);
  assert.match(projectXml, /<dicom path="DICOM\/DICOM\.xml"\/>/);

  const report = JSON.parse(fs.readFileSync(path.join(candidate, "_drc", "candidate-dicom-replacement.json"), "utf8"));
  assert.equal(report.stripSegmentation, true);
});
