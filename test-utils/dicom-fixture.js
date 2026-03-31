"use strict";

const fs = require("fs");
const path = require("path");

const TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN = "1.2.840.10008.1.2.1";
const TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN = "1.2.840.10008.1.2";
const LONG_VR = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);

function createDicomFile(filePath, fields = {}) {
  const metaParts = [];
  if (fields.sopClassUID !== undefined && fields.sopClassUID !== null) {
    metaParts.push(encodeElement(0x0002, 0x0002, "UI", fields.sopClassUID));
  }
  if (fields.sopInstanceUID !== undefined && fields.sopInstanceUID !== null) {
    metaParts.push(encodeElement(0x0002, 0x0003, "UI", fields.sopInstanceUID));
  }
  metaParts.push(encodeElement(0x0002, 0x0010, "UI", TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN));

  const metaLength = metaParts.reduce((total, part) => total + part.length, 0);
  const parts = [
    Buffer.alloc(128),
    Buffer.from("DICM", "ascii"),
    encodeElement(0x0002, 0x0000, "UL", metaLength),
    ...metaParts,
  ];

  const definitions = [
    [0x0008, 0x0008, "CS", "imageType"],
    [0x0008, 0x0016, "UI", "sopClassUID"],
    [0x0008, 0x0018, "UI", "sopInstanceUID"],
    [0x0008, 0x0020, "DA", "studyDate"],
    [0x0008, 0x0021, "DA", "seriesDate"],
    [0x0008, 0x0023, "DA", "contentDate"],
    [0x0008, 0x0030, "TM", "studyTime"],
    [0x0008, 0x0031, "TM", "seriesTime"],
    [0x0008, 0x0033, "TM", "contentTime"],
    [0x0008, 0x0060, "CS", "modality"],
    [0x0008, 0x1030, "LO", "studyDescription"],
    [0x0008, 0x103e, "LO", "seriesDescription"],
    [0x0010, 0x0010, "PN", "patientName"],
    [0x0010, 0x0020, "LO", "patientId"],
    [0x0010, 0x0030, "DA", "patientBirthDate"],
    [0x0010, 0x0040, "CS", "patientSex"],
    [0x0018, 0x0050, "DS", "sliceThickness"],
    [0x0018, 0x1210, "SH", "convolutionKernel"],
    [0x0020, 0x000d, "UI", "studyInstanceUID"],
    [0x0020, 0x000e, "UI", "seriesInstanceUID"],
    [0x0020, 0x0011, "IS", "seriesNumber"],
    [0x0020, 0x0013, "IS", "instanceNumber"],
    [0x0020, 0x0032, "DS", "imagePositionPatient"],
    [0x0028, 0x0002, "US", "samplesPerPixel"],
    [0x0028, 0x0004, "CS", "photometricInterpretation"],
    [0x0028, 0x0010, "US", "rows"],
    [0x0028, 0x0011, "US", "columns"],
    [0x0028, 0x0100, "US", "bitsAllocated"],
    [0x0028, 0x0101, "US", "bitsStored"],
    [0x0028, 0x0102, "US", "highBit"],
    [0x0028, 0x0103, "US", "pixelRepresentation"],
  ];

  for (const [group, element, vr, key] of definitions) {
    if (fields[key] === undefined || fields[key] === null) {
      continue;
    }
    parts.push(encodeElement(group, element, vr, fields[key]));
  }

  if (fields.pixelData !== undefined && fields.pixelData !== null) {
    parts.push(encodeElement(0x7fe0, 0x0010, "OW", fields.pixelData));
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.concat(parts));
}

function createImplicitVrDicomFile(filePath, fields = {}) {
  const metaParts = [];
  if (fields.sopClassUID !== undefined && fields.sopClassUID !== null) {
    metaParts.push(encodeElement(0x0002, 0x0002, "UI", fields.sopClassUID));
  }
  if (fields.sopInstanceUID !== undefined && fields.sopInstanceUID !== null) {
    metaParts.push(encodeElement(0x0002, 0x0003, "UI", fields.sopInstanceUID));
  }
  metaParts.push(encodeElement(0x0002, 0x0010, "UI", TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN));

  const metaLength = metaParts.reduce((total, part) => total + part.length, 0);
  const parts = [
    Buffer.alloc(128),
    Buffer.from("DICM", "ascii"),
    encodeElement(0x0002, 0x0000, "UL", metaLength),
    ...metaParts,
  ];

  const definitions = [
    [0x0008, 0x0008, "CS", "imageType"],
    [0x0008, 0x0016, "UI", "sopClassUID"],
    [0x0008, 0x0018, "UI", "sopInstanceUID"],
    [0x0008, 0x0020, "DA", "studyDate"],
    [0x0008, 0x0021, "DA", "seriesDate"],
    [0x0008, 0x0023, "DA", "contentDate"],
    [0x0008, 0x0030, "TM", "studyTime"],
    [0x0008, 0x0031, "TM", "seriesTime"],
    [0x0008, 0x0033, "TM", "contentTime"],
    [0x0008, 0x0060, "CS", "modality"],
    [0x0008, 0x1030, "LO", "studyDescription"],
    [0x0008, 0x103e, "LO", "seriesDescription"],
  ];

  for (const [group, element, vr, key] of definitions) {
    if (fields[key] === undefined || fields[key] === null) {
      continue;
    }
    parts.push(encodeImplicitElement(group, element, vr, fields[key]));
  }

  if (fields.includeReferencedStudySequence) {
    parts.push(
      encodeUndefinedLengthSequence(0x0008, 0x1110, [
        encodeSequenceItem(
          [encodeImplicitElement(0x0020, 0x000d, "UI", fields.studyInstanceUID ?? "1.2.3.0")],
          true
        ),
      ])
    );
  }

  const tailDefinitions = [
    [0x0010, 0x0010, "PN", "patientName"],
    [0x0010, 0x0020, "LO", "patientId"],
    [0x0010, 0x0030, "DA", "patientBirthDate"],
    [0x0010, 0x0040, "CS", "patientSex"],
    [0x0018, 0x0050, "DS", "sliceThickness"],
    [0x0018, 0x1210, "SH", "convolutionKernel"],
    [0x0020, 0x000d, "UI", "studyInstanceUID"],
    [0x0020, 0x000e, "UI", "seriesInstanceUID"],
    [0x0020, 0x0011, "IS", "seriesNumber"],
    [0x0020, 0x0013, "IS", "instanceNumber"],
    [0x0020, 0x0032, "DS", "imagePositionPatient"],
    [0x0028, 0x0002, "US", "samplesPerPixel"],
    [0x0028, 0x0004, "CS", "photometricInterpretation"],
    [0x0028, 0x0010, "US", "rows"],
    [0x0028, 0x0011, "US", "columns"],
    [0x0028, 0x0100, "US", "bitsAllocated"],
    [0x0028, 0x0101, "US", "bitsStored"],
    [0x0028, 0x0102, "US", "highBit"],
    [0x0028, 0x0103, "US", "pixelRepresentation"],
  ];

  for (const [group, element, vr, key] of tailDefinitions) {
    if (fields[key] === undefined || fields[key] === null) {
      continue;
    }
    parts.push(encodeImplicitElement(group, element, vr, fields[key]));
  }

  if (fields.pixelData !== undefined && fields.pixelData !== null) {
    parts.push(encodeImplicitElement(0x7fe0, 0x0010, "OW", fields.pixelData));
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.concat(parts));
}

function encodeElement(group, element, vr, value) {
  const payload = encodeValue(vr, value);
  if (LONG_VR.has(vr)) {
    const header = Buffer.alloc(12);
    header.writeUInt16LE(group, 0);
    header.writeUInt16LE(element, 2);
    header.write(vr, 4, 2, "ascii");
    header.writeUInt32LE(payload.length, 8);
    return Buffer.concat([header, payload]);
  }

  const header = Buffer.alloc(8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(element, 2);
  header.write(vr, 4, 2, "ascii");
  header.writeUInt16LE(payload.length, 6);
  return Buffer.concat([header, payload]);
}

function encodeImplicitElement(group, element, vr, value) {
  const payload = encodeValue(vr, value);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(element, 2);
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function encodeUndefinedLengthSequence(group, element, items) {
  const header = Buffer.alloc(8);
  header.writeUInt16LE(group, 0);
  header.writeUInt16LE(element, 2);
  header.writeUInt32LE(0xffffffff, 4);
  return Buffer.concat([header, ...items, encodeSequenceDelimiter()]);
}

function encodeSequenceItem(elements, undefinedLength = false) {
  const payload = Buffer.concat(elements);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0xfffe, 0);
  header.writeUInt16LE(0xe000, 2);

  if (undefinedLength) {
    header.writeUInt32LE(0xffffffff, 4);
    return Buffer.concat([header, payload, encodeItemDelimiter()]);
  }

  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

function encodeItemDelimiter() {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt16LE(0xfffe, 0);
  buffer.writeUInt16LE(0xe00d, 2);
  return buffer;
}

function encodeSequenceDelimiter() {
  const buffer = Buffer.alloc(8);
  buffer.writeUInt16LE(0xfffe, 0);
  buffer.writeUInt16LE(0xe0dd, 2);
  return buffer;
}

function encodeValue(vr, value) {
  if (vr === "US") {
    const buffer = Buffer.alloc(2);
    buffer.writeUInt16LE(Number(value), 0);
    return buffer;
  }

  if (Buffer.isBuffer(value)) {
    if (value.length % 2 === 0) {
      return value;
    }
    return Buffer.concat([value, Buffer.from([0x00])]);
  }

  const buffer = Buffer.from(String(value), "utf8");
  if (buffer.length % 2 === 0) {
    return buffer;
  }

  const padByte = vr === "UI" ? 0x00 : 0x20;
  return Buffer.concat([buffer, Buffer.from([padByte])]);
}

module.exports = {
  TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
  TRANSFER_SYNTAX_IMPLICIT_VR_LITTLE_ENDIAN,
  createDicomFile,
  createImplicitVrDicomFile,
};
