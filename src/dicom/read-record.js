"use strict";

const fs = require("fs");
const { LONG_VR, TARGET_TAGS } = require("./constants");
const { trimBinary, trimBinaryString } = require("../utils/values");

function readRecord(filePath) {
  const data = fs.readFileSync(filePath);
  if (data.length < 132 || data.toString("ascii", 128, 132) !== "DICM") {
    return null;
  }

  const record = createEmptyRecord(filePath);
  let offset = 132;
  let transferSyntax = "1.2.840.10008.1.2.1";

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readExplicitLength(data, offset, vr, true);
    offset = nextOffset;

    if (group === 0x0002 && element === 0x0010) {
      transferSyntax = trimBinaryString(data.subarray(valueStart, valueStart + length));
    }
  }

  const explicit = transferSyntax !== "1.2.840.10008.1.2";
  const littleEndian = transferSyntax !== "1.2.840.10008.1.2.2";

  while (offset + 8 <= data.length) {
    const group = readUInt16(data, offset, littleEndian);
    const element = readUInt16(data, offset + 2, littleEndian);
    const tagKey = formatTag(group, element);
    const targetTag = TARGET_TAGS[tagKey];

    let vr = "";
    let length;
    let valueStart;

    if (explicit) {
      vr = data.toString("ascii", offset + 4, offset + 6);
      ({ length, valueStart, nextOffset: offset } = readExplicitLength(data, offset, vr, littleEndian));
    } else {
      vr = targetTag?.vr || "";
      length = readUInt32(data, offset + 4, littleEndian);
      valueStart = offset + 8;
      offset = resolveNextOffset(data, valueStart, length, explicit, littleEndian);
    }

    if (group === 0x7fe0 && element === 0x0010) {
      break;
    }

    if (!targetTag) {
      continue;
    }

    const rawValue = data.subarray(valueStart, valueStart + length);
    record[targetTag.fieldName] = decodeValue(vr, rawValue, littleEndian);
  }

  return record;
}

function createEmptyRecord(filePath) {
  return {
    path: filePath,
    patientName: "",
    patientId: "",
    patientBirthDate: "",
    patientSex: "",
    studyDate: "",
    studyTime: "",
    seriesDate: "",
    seriesTime: "",
    contentDate: "",
    contentTime: "",
    modality: "",
    studyInstanceUID: "",
    studyDescription: "",
    seriesDescription: "",
    sliceThickness: "",
    convolutionKernel: "",
    seriesInstanceUID: "",
    seriesNumber: "",
    instanceNumber: "",
    imagePositionPatient: "",
    rows: null,
    columns: null,
  };
}

function readExplicitLength(buffer, offset, vr, littleEndian) {
  if (LONG_VR.has(vr)) {
    const length = readUInt32(buffer, offset + 8, littleEndian);
    const valueStart = offset + 12;
    return { length, valueStart, nextOffset: resolveNextOffset(buffer, valueStart, length, true, littleEndian) };
  }

  const length = readUInt16(buffer, offset + 6, littleEndian);
  const valueStart = offset + 8;
  return { length, valueStart, nextOffset: resolveNextOffset(buffer, valueStart, length, true, littleEndian) };
}

function resolveNextOffset(buffer, valueStart, length, explicit, littleEndian) {
  if (length !== 0xffffffff) {
    return valueStart + length;
  }

  return skipDelimitedValue(buffer, valueStart, explicit, littleEndian, 0xe0dd);
}

function skipDelimitedValue(buffer, offset, explicit, littleEndian, terminatorElement) {
  let current = offset;

  while (current + 8 <= buffer.length) {
    const group = readUInt16(buffer, current, littleEndian);
    const element = readUInt16(buffer, current + 2, littleEndian);

    if (group === 0xfffe) {
      const length = readUInt32(buffer, current + 4, littleEndian);
      const valueStart = current + 8;

      if (element === terminatorElement) {
        return valueStart;
      }

      if (element === 0xe000) {
        current =
          length === 0xffffffff
            ? skipDelimitedValue(buffer, valueStart, explicit, littleEndian, 0xe00d)
            : valueStart + length;
        continue;
      }

      current = valueStart + Math.max(length, 0);
      continue;
    }

    const { length, valueStart, nextOffset } = readElementLength(buffer, current, explicit, littleEndian);
    current =
      length === 0xffffffff ? skipDelimitedValue(buffer, valueStart, explicit, littleEndian, 0xe0dd) : nextOffset;
  }

  return buffer.length;
}

function readElementLength(buffer, offset, explicit, littleEndian) {
  if (explicit) {
    const vr = buffer.toString("ascii", offset + 4, offset + 6);
    return readExplicitLength(buffer, offset, vr, littleEndian);
  }

  const length = readUInt32(buffer, offset + 4, littleEndian);
  const valueStart = offset + 8;
  return { length, valueStart, nextOffset: valueStart + length };
}

function decodeValue(vr, rawValue, littleEndian) {
  const payload = trimBinary(rawValue);
  if (payload.length === 0) {
    return "";
  }
  if (vr === "US" && payload.length >= 2) {
    return littleEndian ? payload.readUInt16LE(0) : payload.readUInt16BE(0);
  }
  if (vr === "SS" && payload.length >= 2) {
    return littleEndian ? payload.readInt16LE(0) : payload.readInt16BE(0);
  }
  if (vr === "UL" && payload.length >= 4) {
    return littleEndian ? payload.readUInt32LE(0) : payload.readUInt32BE(0);
  }
  if (vr === "SL" && payload.length >= 4) {
    return littleEndian ? payload.readInt32LE(0) : payload.readInt32BE(0);
  }
  if (vr === "FL" && payload.length >= 4) {
    return littleEndian ? payload.readFloatLE(0) : payload.readFloatBE(0);
  }
  if (vr === "FD" && payload.length >= 8) {
    return littleEndian ? payload.readDoubleLE(0) : payload.readDoubleBE(0);
  }
  return trimBinaryString(payload);
}

function readUInt16(buffer, offset, littleEndian) {
  return littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
}

function readUInt32(buffer, offset, littleEndian) {
  return littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
}

function formatTag(group, element) {
  return `${group.toString(16).padStart(4, "0")},${element.toString(16).padStart(4, "0")}`.toUpperCase();
}

module.exports = {
  readRecord,
};
