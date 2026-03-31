"use strict";

const fs = require("fs");
const path = require("path");

const { createDicomFile } = require("./dicom-fixture");

const HEADER_SIZE_PLACEHOLDER = 0x1024;
const FOOTER_SIZE_PLACEHOLDER = 256;
const CT_IMAGE_STORAGE_UID = "1.2.840.10008.5.1.4.1.1.2";

function writeObservedTemplate(root) {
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
  createDicomFile(path.join(root, "template-series", "slot1.dcm"), {
    sopClassUID: CT_IMAGE_STORAGE_UID,
    sopInstanceUID: "slot1",
    studyInstanceUID: "template-study",
    seriesInstanceUID: "template-series",
    studyDate: "20260302",
    studyTime: "143917",
    seriesDate: "20260302",
    seriesTime: "143917",
    contentDate: "20260302",
    contentTime: "143917",
    modality: "CT",
    rows: 1,
    columns: 1,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelData: Buffer.from([0x00, 0x00]),
  });
  createDicomFile(path.join(root, "template-series", "slot2.dcm"), {
    sopClassUID: CT_IMAGE_STORAGE_UID,
    sopInstanceUID: "slot2",
    studyInstanceUID: "template-study",
    seriesInstanceUID: "template-series",
    studyDate: "20260302",
    studyTime: "143917",
    seriesDate: "20260302",
    seriesTime: "143917",
    contentDate: "20260302",
    contentTime: "143917",
    modality: "CT",
    rows: 1,
    columns: 1,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelData: Buffer.from([0x01, 0x00]),
  });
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

function writeObservedSourceDicomSeries(root) {
  createDicomFile(path.join(root, "b.dcm"), {
    imageType: "ORIGINAL\\PRIMARY\\AXIAL",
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
    rows: 2,
    columns: 2,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelData: Buffer.from([0x32, 0x00, 0x3c, 0x00, 0x46, 0x00, 0x50, 0x00]),
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
  });
  createDicomFile(path.join(root, "a.dcm"), {
    imageType: "ORIGINAL\\PRIMARY\\AXIAL",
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
    rows: 2,
    columns: 2,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelData: Buffer.from([0x0a, 0x00, 0x14, 0x00, 0x1e, 0x00, 0x28, 0x00]),
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
  });
  createDicomFile(path.join(root, "c.dcm"), {
    imageType: "ORIGINAL\\PRIMARY\\AXIAL",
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
    rows: 2,
    columns: 2,
    samplesPerPixel: 1,
    photometricInterpretation: "MONOCHROME2",
    bitsAllocated: 16,
    bitsStored: 16,
    highBit: 15,
    pixelRepresentation: 0,
    pixelData: Buffer.from([0x5a, 0x00, 0x64, 0x00, 0x6e, 0x00, 0x78, 0x00]),
    sliceThickness: "1.0",
    convolutionKernel: "B30f",
  });
}

module.exports = {
  CT_IMAGE_STORAGE_UID,
  writeObservedSourceDicomSeries,
  writeObservedTemplate,
};
