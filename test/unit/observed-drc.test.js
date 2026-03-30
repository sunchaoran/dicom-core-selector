"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");

const { replaceObservedDrcDicom } = require("../../src/drc/observed-format");
const { createDicomFile } = require("../../test-utils/dicom-fixture");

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

function writeTemplate(root) {
  fs.mkdirSync(path.join(root, "_drc"), { recursive: true });
  fs.mkdirSync(path.join(root, "segmentation", "template-series"), { recursive: true });
  fs.mkdirSync(path.join(root, "template-series"), { recursive: true });
  fs.mkdirSync(path.join(root, "DICOM"), { recursive: true });

  fs.writeFileSync(path.join(root, "_drc", "header.bin"), Buffer.alloc(HEADER_SIZE_PLACEHOLDER));
  fs.writeFileSync(path.join(root, "_drc", "footer.bin"), Buffer.alloc(FOOTER_SIZE_PLACEHOLDER));

  fs.writeFileSync(
    path.join(root, "project.xml"),
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
        '<project name="template.drc" date="2026.03.02 15:10:04">\r\n' +
        '  <segmentation path="segmentation/template-series/project.xml" series_uid="template-series"/>\r\n' +
        '  <segments_display_order series_uid="template-series" number_within_series="0"/>\r\n' +
        '  <dicom path="DICOM/DICOM.xml"/>\r\n' +
        "</project>\r\n",
      "utf8"
    )
  );
  fs.writeFileSync(
    path.join(root, "segmentation", "template-series", "project.xml"),
    Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\r\n<project name="template-series"/>\r\n', "utf8")
  );
  fs.writeFileSync(path.join(root, "template-series", "slot1.dcm"), Buffer.from("old-1", "utf8"));
  fs.writeFileSync(path.join(root, "template-series", "slot2.dcm"), Buffer.from("old-2", "utf8"));
  fs.writeFileSync(
    path.join(root, "DICOM", "DICOM.xml"),
    Buffer.from(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        "<DicomInfo>\n" +
        "  <PatientInfo>\n" +
        "    <FullName>TEMPLATE</FullName>\n" +
        "    <PID>TEMPLATE-ID</PID>\n" +
        "    <Sex>F</Sex>\n" +
        "    <Birthday>19630210</Birthday>\n" +
        '    <Study UID="template-study">\n' +
        "      <Date>20260302</Date>\n" +
        "      <Time>143917</Time>\n" +
        "      <Description>Template Study</Description>\n" +
        '      <Series UID="template-series">\n' +
        "        <Description>1233</Description>\n" +
        "        <Date>20260302</Date>\n" +
        "        <Time>143917</Time>\n" +
        "        <Modality>CT</Modality>\n" +
        '        <Image UID="slot1">\n' +
        "          <Path>/template-series/slot1.dcm</Path>\n" +
        `          <SopClassUID>${CT_IMAGE_STORAGE_UID}</SopClassUID>\n` +
        "          <TransferSyntax>1.2.840.10008.1.2.1</TransferSyntax>\n" +
        "          <ImageDate>20260302</ImageDate>\n" +
        "          <ImageTime>143917</ImageTime>\n" +
        "          <ImageNumber>1</ImageNumber>\n" +
        "        </Image>\n" +
        '        <Image UID="slot2">\n' +
        "          <Path>/template-series/slot2.dcm</Path>\n" +
        `          <SopClassUID>${CT_IMAGE_STORAGE_UID}</SopClassUID>\n` +
        "          <TransferSyntax>1.2.840.10008.1.2.1</TransferSyntax>\n" +
        "          <ImageDate>20260302</ImageDate>\n" +
        "          <ImageTime>143917</ImageTime>\n" +
        "          <ImageNumber>2</ImageNumber>\n" +
        "        </Image>\n" +
        "      </Series>\n" +
        "    </Study>\n" +
        "  </PatientInfo>\n" +
        "</DicomInfo>\n",
      "utf8"
    )
  );

  const manifest = {
    format: "vitaworks-observed-v1",
    headerFile: "_drc/header.bin",
    footerFile: "_drc/footer.bin",
    files: [
      { type: "projectXml", path: "project.xml", footerRecordOffset: 0, storedOffset: 20, storedSize: 100 },
      {
        type: "segmentationProjectXml",
        path: "segmentation/template-series/project.xml",
        footerRecordOffset: 36,
        storedOffset: 120,
        storedSize: 80,
      },
      { type: "dcm", path: "template-series/slot1.dcm", footerRecordOffset: 72, storedOffset: 240, storedSize: 10 },
      { type: "dcm", path: "template-series/slot2.dcm", footerRecordOffset: 108, storedOffset: 260, storedSize: 10 },
      { type: "dicomInfoXml", path: "DICOM/DICOM.xml", footerRecordOffset: 144, storedOffset: 280, storedSize: 400 },
    ],
  };
  fs.writeFileSync(path.join(root, "_drc", "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

function writeSourceDicomSeries(root) {
  createDicomFile(path.join(root, "b.dcm"), {
    patientName: "ZHONG^YUE^YING",
    patientId: "45629553",
    patientSex: "F",
    patientBirthDate: "19630210",
    studyInstanceUID: "1.2.3.study",
    seriesInstanceUID: "1.2.3.series",
    sopInstanceUID: "1.2.3.image2",
    sopClassUID: CT_IMAGE_STORAGE_UID,
    studyDate: "20260102",
    studyTime: "110203",
    seriesDate: "20260102",
    seriesTime: "111111",
    contentDate: "20260103",
    contentTime: "121314",
    modality: "CT",
    studyDescription: "Chest Study",
    seriesDescription: "Thin B30f",
    seriesNumber: "7",
    instanceNumber: "2",
    imagePositionPatient: "0\\0\\-180",
  });
  createDicomFile(path.join(root, "a.dcm"), {
    patientName: "ZHONG^YUE^YING",
    patientId: "45629553",
    patientSex: "F",
    patientBirthDate: "19630210",
    studyInstanceUID: "1.2.3.study",
    seriesInstanceUID: "1.2.3.series",
    sopInstanceUID: "1.2.3.image1",
    sopClassUID: CT_IMAGE_STORAGE_UID,
    studyDate: "20260102",
    studyTime: "110203",
    seriesDate: "20260102",
    seriesTime: "111111",
    contentDate: "20260103",
    contentTime: "121212",
    modality: "CT",
    studyDescription: "Chest Study",
    seriesDescription: "Thin B30f",
    seriesNumber: "7",
    instanceNumber: "1",
    imagePositionPatient: "0\\0\\-181",
  });
  createDicomFile(path.join(root, "c.dcm"), {
    patientName: "ZHONG^YUE^YING",
    patientId: "45629553",
    patientSex: "F",
    patientBirthDate: "19630210",
    studyInstanceUID: "1.2.3.study",
    seriesInstanceUID: "1.2.3.series",
    sopInstanceUID: "1.2.3.image3",
    sopClassUID: CT_IMAGE_STORAGE_UID,
    studyDate: "20260102",
    studyTime: "110203",
    seriesDate: "20260102",
    seriesTime: "111111",
    contentDate: "20260103",
    contentTime: "121416",
    modality: "CT",
    studyDescription: "Chest Study",
    seriesDescription: "Thin B30f",
    seriesNumber: "7",
    instanceNumber: "3",
    imagePositionPatient: "0\\0\\-179",
  });
}

const HEADER_SIZE_PLACEHOLDER = 32;
const FOOTER_SIZE_PLACEHOLDER = 32;
const CT_IMAGE_STORAGE_UID = "1.2.840.10008.5.1.4.1.1.2";

test("replaceObservedDrcDicom copies selected DICOM files and rebuilds DICOM.xml", (t) => {
  const { template, source, candidate } = createWorkspace(t);
  writeTemplate(template);
  writeSourceDicomSeries(source);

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
  writeTemplate(template);
  writeSourceDicomSeries(source);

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
