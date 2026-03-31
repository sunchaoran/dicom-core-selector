"use strict";

const fs = require("fs");
const path = require("path");
const { parseZ, safeInt, trimBinary, trimBinaryString } = require("../utils/values");

// Everything in this module is derived from one observed VitaWorks sample.
// Treat these constants as "currently observed layout", not as a guaranteed spec.
const HEADER_SIZE = 0x1024;
const FOOTER_RECORD_SIZE = 36;
const SEPARATOR_SIZE = 16;
// footer.logical_offset points to payload_start - 0x1010 in the observed sample.
// This is not the same thing as HEADER_SIZE and should not be "simplified".
const LOGICAL_OFFSET_BASE = 0x1010;
const FOOTER_ROOT_PREFIX_SIZE = 10;
const XML_DECL = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>');
const PLY_MAGIC = Buffer.from("ply\nformat binary_little_endian 1.0\n");
const DICM_MAGIC = Buffer.from("DICM");
const DICOM_LONG_VR = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"]);
const DEFAULT_TRANSFER_SYNTAX = "1.2.840.10008.1.2.1";
const DEFAULT_SOP_CLASS_UID = "1.2.840.10008.5.1.4.1.1.2";
const SOURCE_DICOM_TAGS = {
  "0002,0000": "fileMetaGroupLength",
  "0002,0003": "mediaStorageSopInstanceUID",
  "0008,0016": "sopClassUID",
  "0008,0018": "sopInstanceUID",
  "0008,0020": "studyDate",
  "0008,0021": "seriesDate",
  "0008,0023": "contentDate",
  "0008,0030": "studyTime",
  "0008,0031": "seriesTime",
  "0008,0033": "contentTime",
  "0008,0060": "modality",
  "0008,1030": "studyDescription",
  "0008,103E": "seriesDescription",
  "0010,0010": "patientName",
  "0010,0020": "patientId",
  "0010,0030": "patientBirthDate",
  "0010,0040": "patientSex",
  "0020,000D": "studyInstanceUID",
  "0020,000E": "seriesInstanceUID",
  "0020,0011": "seriesNumber",
  "0020,0013": "instanceNumber",
  "0020,0032": "imagePositionPatient",
};

function findAll(buffer, needle, start = 0, end = buffer.length) {
  const hits = [];
  let cursor = start;
  while (cursor < end) {
    const found = buffer.indexOf(needle, cursor);
    if (found === -1 || found >= end) {
      break;
    }
    hits.push(found);
    cursor = found + 1;
  }
  return hits;
}

function readXmlChunk(buffer, start, endTag) {
  const tagOffset = buffer.indexOf(Buffer.from(endTag), start);
  if (tagOffset === -1) {
    throw new Error(`Unable to locate XML end tag ${endTag} from offset ${start}.`);
  }

  let end = tagOffset + Buffer.byteLength(endTag);
  if (buffer[end] === 0x0d && buffer[end + 1] === 0x0a) {
    end += 2;
  } else if (buffer[end] === 0x0a) {
    end += 1;
  }

  return {
    start,
    end,
    payload: buffer.subarray(start, end),
  };
}

function parsePlyChunkSize(buffer, start, limit) {
  const headerTerminator = Buffer.from("end_header\n");
  const headerEnd = buffer.indexOf(headerTerminator, start);
  if (headerEnd === -1 || headerEnd >= limit) {
    throw new Error(`Unable to locate PLY header terminator from offset ${start}.`);
  }

  const headerLimit = headerEnd + headerTerminator.length;
  const headerText = buffer.subarray(start, headerLimit).toString("ascii");
  const vertexMatch = headerText.match(/element vertex (\d+)/);
  const faceMatch = headerText.match(/element face (\d+)/);
  if (!vertexMatch || !faceMatch) {
    throw new Error(`Unable to parse PLY counts from offset ${start}.`);
  }

  const vertexCount = Number(vertexMatch[1]);
  const faceCount = Number(faceMatch[1]);

  return {
    vertexCount,
    faceCount,
    size: (headerLimit - start) + vertexCount * 15 + faceCount * 13,
  };
}

function readUtf16BeString(buffer, start, byteLength) {
  const slice = buffer.subarray(start, start + byteLength);
  const swapped = Buffer.alloc(slice.length);
  for (let index = 0; index < slice.length; index += 2) {
    swapped[index] = slice[index + 1];
    swapped[index + 1] = slice[index];
  }
  return swapped.toString("utf16le");
}

function isReadableFooterName(name) {
  return [...name].every((character) => {
    const code = character.codePointAt(0);
    return (
      (code >= 32 && code < 127) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      " ._-/:" .includes(character)
    );
  });
}

function parseObservedFooterNameEntries(footer, options = {}) {
  const maxOffsetExclusive = options.maxOffsetExclusive ?? footer.length;
  const candidates = [];
  for (let offset = 0; offset + 12 <= footer.length; offset += 2) {
    const nameByteLength = footer.readUInt16BE(offset + 4);
    if (nameByteLength <= 0 || nameByteLength % 2 !== 0) {
      continue;
    }

    const nameStart = offset + 6;
    const trailerStart = nameStart + nameByteLength;
    if (trailerStart + 6 > maxOffsetExclusive) {
      continue;
    }

    const trailer = footer.subarray(trailerStart, trailerStart + 6);
    if (!trailer.equals(Buffer.alloc(6))) {
      continue;
    }

    const name = readUtf16BeString(footer, nameStart, nameByteLength);
    if (!name || !isReadableFooterName(name)) {
      continue;
    }

    candidates.push({
      offset,
      id: footer.readUInt16BE(offset),
      flags: footer.readUInt16BE(offset + 2),
      nameByteLength,
      name,
    });
  }

  candidates.sort((left, right) => left.offset - right.offset);

  const entries = [];
  let nextAllowedOffset = -1;
  for (const candidate of candidates) {
    if (candidate.offset < nextAllowedOffset) {
      continue;
    }

    entries.push(candidate);
    // Name entries are decoded heuristically from a raw byte range. We skip any
    // overlapping candidate once a higher-confidence entry has been accepted.
    nextAllowedOffset = candidate.offset + 6 + candidate.nameByteLength;
  }

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const baseLength = 6 + entry.nameByteLength + 6;
    const nextOffset = entries[index + 1] ? entries[index + 1].offset : null;
    entry.baseLength = baseLength;
    entry.gapAfter = nextOffset === null ? 0 : nextOffset - (entry.offset + baseLength);
    entry.totalLength = baseLength + entry.gapAfter;
    entry.kind = /\.(dcm|xml|ply)$/i.test(entry.name) ? "file" : "directory";
  }

  return entries;
}

function parseObservedFooterRecordEntries(footer, recordTableStart, recordTableEnd) {
  const entries = [];
  for (let offset = recordTableStart; offset < recordTableEnd; offset += FOOTER_RECORD_SIZE) {
    entries.push({
      offset,
      id: footer.readUInt32BE(offset),
      flags: footer.readUInt32BE(offset + 4),
      logicalOffset: Number(footer.readBigUInt64BE(offset + 8)),
      size: Number(footer.readBigUInt64BE(offset + 16)),
      reserved: Number(footer.readBigUInt64BE(offset + 24)),
      reservedTail: footer.readUInt32BE(offset + 32),
    });
  }
  return entries;
}

function parseObservedFooterStructure(footer, footerRecordOffsets = []) {
  const recordTableStart = footerRecordOffsets.length > 0 ? Math.min(...footerRecordOffsets) : null;
  const recordTableEnd = footerRecordOffsets.length > 0 ? Math.max(...footerRecordOffsets) + FOOTER_RECORD_SIZE : null;
  const nameEntries = parseObservedFooterNameEntries(footer, {
    maxOffsetExclusive: recordTableStart ?? footer.length,
  });
  if (nameEntries.length === 0) {
    throw new Error("Unable to decode footer name entries.");
  }

  const nameSectionEnd = nameEntries.at(-1).offset + nameEntries.at(-1).baseLength;

  const recordEntries =
    recordTableStart === null || recordTableEnd === null
      ? []
      : parseObservedFooterRecordEntries(footer, recordTableStart, recordTableEnd);

  return {
    rootPrefixSize: FOOTER_ROOT_PREFIX_SIZE,
    rootPrefixHex: footer.subarray(0, FOOTER_ROOT_PREFIX_SIZE).toString("hex"),
    nameEntries,
    nameSectionEnd,
    recordHeaderStart: nameSectionEnd,
    recordHeaderEnd: recordTableStart,
    recordHeaderHex:
      recordTableStart === null ? "" : footer.subarray(nameSectionEnd, recordTableStart).toString("hex"),
    recordTableStart,
    recordTableEnd,
    recordEntries,
    tailStart: recordTableEnd,
    tailHex: recordTableEnd === null ? "" : footer.subarray(recordTableEnd).toString("hex"),
    tailByteLength: recordTableEnd === null ? 0 : footer.length - recordTableEnd,
  };
}

function buildObservedStructureReport(parsed) {
  const footerStructure = parseObservedFooterStructure(
    parsed.footer,
    parsed.chunkDescriptors.map((chunk) => chunk.footerRecordOffset)
  );

  return {
    headerSize: parsed.header.length,
    footerSize: parsed.footer.length,
    chunkCount: parsed.chunkDescriptors.length,
    fileTypeCounts: countBy(parsed.chunkDescriptors, (chunk) => chunk.type),
    footer: {
      nameEntryCount: footerStructure.nameEntries.length,
      nameGapCounts: countBy(footerStructure.nameEntries, (entry) => String(entry.gapAfter)),
      recordCount: footerStructure.recordEntries.length,
      recordIdRange: {
        min: Math.min(...footerStructure.recordEntries.map((entry) => entry.id)),
        max: Math.max(...footerStructure.recordEntries.map((entry) => entry.id)),
      },
      recordHeaderByteLength:
        footerStructure.recordTableStart === null ? 0 : footerStructure.recordTableStart - footerStructure.nameSectionEnd,
      tailByteLength: footerStructure.tailByteLength,
    },
    chunks: parsed.chunkDescriptors.map((chunk) => ({
      type: chunk.type,
      path: chunk.path,
      storedOffset: chunk.storedOffset,
      storedSize: chunk.storedSize,
      footerRecordOffset: chunk.footerRecordOffset,
      footerRecordId: parsed.footer.readUInt32BE(chunk.footerRecordOffset),
    })),
    footerStructure,
  };
}

function countBy(items, getKey) {
  return items.reduce((result, item) => {
    const key = getKey(item);
    result[key] = (result[key] ?? 0) + 1;
    return result;
  }, {});
}

function parseObservedDrc(srcPath) {
  const buffer = fs.readFileSync(srcPath);
  const xmlStarts = findAll(buffer, XML_DECL);
  if (xmlStarts.length < 3) {
    throw new Error("Expected at least 3 XML chunks in the observed DRC layout.");
  }

  const firstDicm = buffer.indexOf(DICM_MAGIC);
  if (firstDicm === -1) {
    throw new Error("Unable to find DICOM payloads in the observed DRC layout.");
  }

  const dicomRegionStart = firstDicm - 128;
  const header = Buffer.from(buffer.subarray(0, HEADER_SIZE));

  // The current parser assumes the known chunk order from the observed sample:
  // project.xml -> segmentation project.xml -> mesh.ply* -> DICOM* -> DICOM.xml -> footer.
  // If VitaWorks emits a different order in another build, parsing should fail loudly.
  const topProject = readXmlChunk(buffer, xmlStarts[0], "</project>");
  const segmentationProject = readXmlChunk(buffer, xmlStarts[1], "</project>");
  const dicomInfo = readXmlChunk(buffer, xmlStarts[2], "</DicomInfo>");

  const plyOffsets = findAll(buffer, PLY_MAGIC, 0, dicomRegionStart);
  const plyChunks = [];
  for (const offset of plyOffsets) {
    const { size, vertexCount, faceCount } = parsePlyChunkSize(buffer, offset, dicomRegionStart);
    plyChunks.push({
      type: "mesh",
      start: offset,
      end: offset + size,
      payload: buffer.subarray(offset, offset + size),
      vertexCount,
      faceCount,
    });
  }

  const dicmOffsets = findAll(buffer, DICM_MAGIC, dicomRegionStart, dicomInfo.start);
  const dicomStarts = dicmOffsets.map((offset) => offset - 128);
  const dicomChunks = [];
  for (let index = 0; index < dicomStarts.length; index += 1) {
    const start = dicomStarts[index];
    const payloadEnd = index + 1 < dicomStarts.length ? dicomStarts[index + 1] - SEPARATOR_SIZE : dicomInfo.start - SEPARATOR_SIZE;
    dicomChunks.push({
      type: "dcm",
      start,
      end: payloadEnd,
      payload: buffer.subarray(start, payloadEnd),
    });
  }

  const footerStart = dicomInfo.end + SEPARATOR_SIZE;
  const footer = Buffer.from(buffer.subarray(footerStart));

  const chunkPaths = buildObservedChunkPaths({
    topProject: topProject.payload,
    segmentationProject: segmentationProject.payload,
    dicomInfo: dicomInfo.payload,
  });

  const chunkDescriptors = [
    {
      type: "projectXml",
      path: "project.xml",
      payload: topProject.payload,
      storedOffset: topProject.start - LOGICAL_OFFSET_BASE,
      storedSize: topProject.payload.length,
    },
    {
      type: "segmentationProjectXml",
      path: chunkPaths.segmentationProjectPath,
      payload: segmentationProject.payload,
      storedOffset: segmentationProject.start - LOGICAL_OFFSET_BASE,
      storedSize: segmentationProject.payload.length,
    },
    ...plyChunks.map((chunk, index) => ({
      type: "mesh",
      path: chunkPaths.meshPaths[index],
      payload: chunk.payload,
      storedOffset: chunk.start - LOGICAL_OFFSET_BASE,
      storedSize: chunk.payload.length,
    })),
    ...dicomChunks.map((chunk, index) => ({
      type: "dcm",
      path: chunkPaths.dicomPaths[index],
      payload: chunk.payload,
      storedOffset: chunk.start - LOGICAL_OFFSET_BASE,
      storedSize: chunk.payload.length,
    })),
    {
      type: "dicomInfoXml",
      path: "DICOM/DICOM.xml",
      payload: dicomInfo.payload,
      storedOffset: dicomInfo.start - LOGICAL_OFFSET_BASE,
      storedSize: dicomInfo.payload.length,
    },
  ];

  if (chunkDescriptors.length !== 171) {
    throw new Error(`Expected 171 file chunks in the observed layout, found ${chunkDescriptors.length}.`);
  }

  const footerRecordPositions = chunkDescriptors.map((chunk) =>
    findFooterRecordOffset(footer, chunk.storedOffset, chunk.storedSize)
  );

  const footerStructure = parseObservedFooterStructure(footer, footerRecordPositions);

  return {
    buffer,
    header,
    footer,
    footerStart,
    footerStructure,
    chunkDescriptors: chunkDescriptors.map((chunk, index) => ({
      ...chunk,
      footerRecordOffset: footerRecordPositions[index],
    })),
  };
}

function scanFilesRecursively(root) {
  const queue = [path.resolve(root)];
  const files = [];
  while (queue.length > 0) {
    const current = queue.pop();
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const entry of entries) {
      const targetPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        queue.push(targetPath);
        continue;
      }
      if (entry.isFile()) {
        files.push(targetPath);
      }
    }
  }
  return files.sort((left, right) => left.localeCompare(right));
}

function readObservedSourceDicom(filePath) {
  const data = fs.readFileSync(filePath);
  if (data.length < 132 || data.toString("ascii", 128, 132) !== "DICM") {
    return null;
  }

  const record = {
    path: filePath,
    transferSyntax: DEFAULT_TRANSFER_SYNTAX,
    modality: "",
    studyDescription: "",
    seriesDescription: "",
    patientName: "",
    patientId: "",
    patientSex: "",
    patientBirthDate: "",
    studyInstanceUID: "",
    seriesInstanceUID: "",
    seriesNumber: "",
    instanceNumber: "",
    imagePositionPatient: "",
    studyDate: "",
    studyTime: "",
    seriesDate: "",
    seriesTime: "",
    contentDate: "",
    contentTime: "",
    sopClassUID: "",
    sopInstanceUID: "",
  };

  let offset = 132;
  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);
    if (group === 0x0002 && element === 0x0010) {
      record.transferSyntax = trimBinaryString(data.subarray(valueStart, valueStart + length));
    }
    offset = nextOffset;
  }

  const explicit = record.transferSyntax !== "1.2.840.10008.1.2";
  const littleEndian = record.transferSyntax !== "1.2.840.10008.1.2.2";

  while (offset + 8 <= data.length) {
    const group = readDicomUInt16(data, offset, littleEndian);
    const element = readDicomUInt16(data, offset + 2, littleEndian);
    const tagKey = formatDicomTag(group, element);

    let vr = "";
    let length;
    let valueStart;

    if (explicit) {
      vr = data.toString("ascii", offset + 4, offset + 6);
      ({ length, valueStart, nextOffset: offset } = readDicomExplicitLength(data, offset, vr, littleEndian));
    } else {
      length = readDicomUInt32(data, offset + 4, littleEndian);
      valueStart = offset + 8;
      offset = valueStart + length;
    }

    if (group === 0x7fe0 && element === 0x0010) {
      break;
    }

    const fieldName = SOURCE_DICOM_TAGS[tagKey];
    if (!fieldName) {
      continue;
    }

    const rawValue = data.subarray(valueStart, valueStart + length);
    record[fieldName] = decodeObservedDicomValue(vr, rawValue, littleEndian);
  }

  return record;
}

function encodeObservedDicomValue(vr, value, littleEndian) {
  if (vr === "UL") {
    const buffer = Buffer.alloc(4);
    if (littleEndian) {
      buffer.writeUInt32LE(Number(value), 0);
    } else {
      buffer.writeUInt32BE(Number(value), 0);
    }
    return buffer;
  }

  const text = String(value ?? "");
  const buffer = Buffer.from(text, "utf8");
  if (buffer.length % 2 === 0) {
    return buffer;
  }

  const padByte = vr === "UI" ? 0x00 : 0x20;
  return Buffer.concat([buffer, Buffer.from([padByte])]);
}

function buildObservedExplicitDicomElement(group, element, vr, value, littleEndian) {
  const payload = encodeObservedDicomValue(vr, value, littleEndian);
  if (DICOM_LONG_VR.has(vr)) {
    const header = Buffer.alloc(12);
    if (littleEndian) {
      header.writeUInt16LE(group, 0);
      header.writeUInt16LE(element, 2);
      header.write(vr, 4, 2, "ascii");
      header.writeUInt32LE(payload.length, 8);
    } else {
      header.writeUInt16BE(group, 0);
      header.writeUInt16BE(element, 2);
      header.write(vr, 4, 2, "ascii");
      header.writeUInt32BE(payload.length, 8);
    }
    return Buffer.concat([header, payload]);
  }

  const header = Buffer.alloc(8);
  if (littleEndian) {
    header.writeUInt16LE(group, 0);
    header.writeUInt16LE(element, 2);
    header.write(vr, 4, 2, "ascii");
    header.writeUInt16LE(payload.length, 6);
  } else {
    header.writeUInt16BE(group, 0);
    header.writeUInt16BE(element, 2);
    header.write(vr, 4, 2, "ascii");
    header.writeUInt16BE(payload.length, 6);
  }
  return Buffer.concat([header, payload]);
}

function rewriteObservedDicomUids({ src, dst, seriesInstanceUID, sopInstanceUID }) {
  const data = fs.readFileSync(src);
  if (data.length < 132 || data.toString("ascii", 128, 132) !== "DICM") {
    throw new Error(`Not a DICOM Part 10 file: ${src}`);
  }

  const preamble = data.subarray(0, 132);
  let offset = 132;
  let transferSyntax = DEFAULT_TRANSFER_SYNTAX;
  const metaEntries = [];
  let metaGroupLengthIndex = -1;

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);
    const tagKey = formatDicomTag(group, element);

    if (tagKey === "0002,0010") {
      transferSyntax = trimBinaryString(data.subarray(valueStart, valueStart + length));
    }

    let buffer = data.subarray(offset, nextOffset);
    if (tagKey === "0002,0003") {
      buffer = buildObservedExplicitDicomElement(group, element, vr, sopInstanceUID, true);
    } else if (tagKey === "0002,0000") {
      metaGroupLengthIndex = metaEntries.length;
    }

    metaEntries.push({ group, element, vr, tagKey, buffer });
    offset = nextOffset;
  }

  const explicit = transferSyntax !== "1.2.840.10008.1.2";
  const littleEndian = transferSyntax !== "1.2.840.10008.1.2.2";
  if (!explicit || !littleEndian) {
    throw new Error(
      `Observed DRC UID rewriting currently only supports Explicit VR Little Endian DICOM, got ${transferSyntax}.`
    );
  }

  const datasetBuffers = [];
  while (offset < data.length) {
    if (offset + 8 > data.length) {
      datasetBuffers.push(data.subarray(offset));
      break;
    }

    const group = readDicomUInt16(data, offset, littleEndian);
    const element = readDicomUInt16(data, offset + 2, littleEndian);
    if (group === 0x7fe0 && element === 0x0010) {
      datasetBuffers.push(data.subarray(offset));
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { nextOffset } = readDicomExplicitLength(data, offset, vr, littleEndian);
    const tagKey = formatDicomTag(group, element);

    let buffer = data.subarray(offset, nextOffset);
    if (tagKey === "0008,0018") {
      buffer = buildObservedExplicitDicomElement(group, element, vr, sopInstanceUID, littleEndian);
    } else if (tagKey === "0020,000E") {
      buffer = buildObservedExplicitDicomElement(group, element, vr, seriesInstanceUID, littleEndian);
    }

    datasetBuffers.push(buffer);
    offset = nextOffset;
  }

  if (metaGroupLengthIndex !== -1) {
    const metaPayloadLength = metaEntries
      .slice(metaGroupLengthIndex + 1)
      .reduce((total, entry) => total + entry.buffer.length, 0);
    metaEntries[metaGroupLengthIndex].buffer = buildObservedExplicitDicomElement(
      0x0002,
      0x0000,
      "UL",
      metaPayloadLength,
      true
    );
  }

  const output = Buffer.concat([
    preamble,
    ...metaEntries.map((entry) => entry.buffer),
    ...datasetBuffers,
  ]);
  fs.writeFileSync(dst, output);
}

function readDicomExplicitLength(buffer, offset, vr, littleEndian) {
  if (DICOM_LONG_VR.has(vr)) {
    const length = readDicomUInt32(buffer, offset + 8, littleEndian);
    const valueStart = offset + 12;
    return { length, valueStart, nextOffset: valueStart + length };
  }

  const length = readDicomUInt16(buffer, offset + 6, littleEndian);
  const valueStart = offset + 8;
  return { length, valueStart, nextOffset: valueStart + length };
}

function decodeObservedDicomValue(vr, rawValue, littleEndian) {
  const payload = trimBinary(rawValue);
  if (payload.length === 0) {
    return "";
  }
  if (vr === "US" && payload.length >= 2) {
    return littleEndian ? String(payload.readUInt16LE(0)) : String(payload.readUInt16BE(0));
  }
  if (vr === "UL" && payload.length >= 4) {
    return littleEndian ? String(payload.readUInt32LE(0)) : String(payload.readUInt32BE(0));
  }
  return trimBinaryString(payload);
}

function readDicomUInt16(buffer, offset, littleEndian) {
  return littleEndian ? buffer.readUInt16LE(offset) : buffer.readUInt16BE(offset);
}

function readDicomUInt32(buffer, offset, littleEndian) {
  return littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset);
}

function formatDicomTag(group, element) {
  return `${group.toString(16).padStart(4, "0")},${element.toString(16).padStart(4, "0")}`.toUpperCase();
}

function listSortedSourceDicomRecords(dicomSrc) {
  const records = [];
  for (const filePath of scanFilesRecursively(dicomSrc)) {
    const record = readObservedSourceDicom(filePath);
    if (record) {
      records.push(record);
    }
  }

  // This ordering is only a best-effort replacement heuristic.
  // We sort by InstanceNumber first because the observed template's DICOM.xml uses
  // ImageNumber in scan order, but we have not yet proven VitaWorks' true rule.
  records.sort((left, right) => {
    const instanceOrder = safeInt(left.instanceNumber) - safeInt(right.instanceNumber);
    if (instanceOrder !== 0) {
      return instanceOrder;
    }

    const leftZ = parseZ(left.imagePositionPatient);
    const rightZ = parseZ(right.imagePositionPatient);
    if (leftZ !== null || rightZ !== null) {
      const safeLeftZ = leftZ ?? Number.POSITIVE_INFINITY;
      const safeRightZ = rightZ ?? Number.POSITIVE_INFINITY;
      if (safeLeftZ !== safeRightZ) {
        return safeLeftZ - safeRightZ;
      }
    }

    return path.basename(left.path).localeCompare(path.basename(right.path));
  });

  return records;
}

function selectSourceDicomRecords(records, expectedCount, selectionMode, startIndex) {
  if (selectionMode === "exact") {
    if (records.length !== expectedCount) {
      throw new Error(`Expected exactly ${expectedCount} source DICOM files, found ${records.length}.`);
    }
    if (startIndex !== 0) {
      throw new Error("--start is only supported when selection mode is truncate.");
    }
    return records;
  }

  if (selectionMode !== "truncate") {
    throw new Error(`Unsupported selection mode: ${selectionMode}`);
  }

  if (startIndex < 0) {
    throw new Error("startIndex must be >= 0.");
  }

  if (records.length < startIndex + expectedCount) {
    throw new Error(
      `Need at least ${startIndex + expectedCount} source DICOM files for truncate mode, found ${records.length}.`
    );
  }

  return records.slice(startIndex, startIndex + expectedCount);
}

function readTemplateDicomDefaults(xmlText) {
  return {
    fullName: extractXmlValue(xmlText, "FullName"),
    patientId: extractXmlValue(xmlText, "PID"),
    patientSex: extractXmlValue(xmlText, "Sex"),
    patientBirthDate: extractXmlValue(xmlText, "Birthday"),
    studyUid: extractXmlAttribute(xmlText, "Study", "UID"),
    studyDate: extractXmlValue(xmlText, "Date"),
    studyTime: extractXmlValue(xmlText, "Time"),
    studyDescription: extractXmlValue(xmlText, "Description"),
    seriesUid: extractXmlAttribute(xmlText, "Series", "UID"),
    seriesDescription: extractSeriesDescription(xmlText),
    modality: extractXmlValue(xmlText, "Modality"),
  };
}

function extractXmlValue(xmlText, tagName) {
  const match = xmlText.match(new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`));
  return match ? match[1].trim() : "";
}

function extractXmlAttribute(xmlText, tagName, attributeName) {
  const match = xmlText.match(new RegExp(`<${tagName}[^>]*${attributeName}="([^"]+)"`));
  return match ? match[1] : "";
}

function extractSeriesDescription(xmlText) {
  const seriesMatch = xmlText.match(/<Series\b[\s\S]*?<Description>([\s\S]*?)<\/Description>/);
  return seriesMatch ? seriesMatch[1].trim() : "";
}

function escapeXmlText(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatPersonName(value) {
  return String(value || "")
    .replace(/\^+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeObservedDateDigits(value) {
  return String(value || "").replace(/\D/g, "");
}

function splitObservedTimeDigits(value) {
  const normalized = String(value || "").replace(/[^0-9.]/g, "");
  const dotIndex = normalized.indexOf(".");
  if (dotIndex === -1) {
    return {
      wholeDigits: normalized.replace(/\D/g, ""),
      fractionDigits: "",
    };
  }

  return {
    wholeDigits: normalized.slice(0, dotIndex).replace(/\D/g, ""),
    fractionDigits: normalized.slice(dotIndex + 1).replace(/\D/g, ""),
  };
}

function formatObservedDateLike(currentValue, nextValue) {
  const currentText = String(currentValue || "");
  const targetLength = Buffer.byteLength(currentText, "utf8");
  if (targetLength === 0) {
    return "";
  }

  const fallbackDigits = normalizeObservedDateDigits(currentText);
  const nextDigits = normalizeObservedDateDigits(nextValue) || fallbackDigits;
  return nextDigits.padEnd(targetLength, "0").slice(0, targetLength);
}

function formatObservedTimeLike(currentValue, nextValue) {
  const currentText = String(currentValue || "");
  const targetLength = Buffer.byteLength(currentText, "utf8");
  if (targetLength === 0) {
    return "";
  }

  const fallback = splitObservedTimeDigits(currentText);
  const next = splitObservedTimeDigits(nextValue);
  const wholeDigits = (next.wholeDigits || fallback.wholeDigits).padEnd(6, "0").slice(0, 6);
  const fractionDigits = next.fractionDigits || fallback.fractionDigits;

  if (currentText.includes(".") && targetLength >= 7) {
    const fractionLength = targetLength - 7;
    return `${wholeDigits}.${fractionDigits.padEnd(fractionLength, "0").slice(0, fractionLength)}`;
  }

  return `${wholeDigits}${fractionDigits}`.padEnd(targetLength, "0").slice(0, targetLength);
}

function formatObservedProjectDateLike(currentValue, nextDate, nextTime) {
  const currentText = String(currentValue || "");
  const currentMatch = currentText.match(/^(\d{4})\.(\d{2})\.(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  if (!currentMatch) {
    return currentText;
  }

  const fallbackDate = `${currentMatch[1]}${currentMatch[2]}${currentMatch[3]}`;
  const fallbackTime = `${currentMatch[4]}${currentMatch[5]}${currentMatch[6]}`;
  const nextDateDigits = normalizeObservedDateDigits(nextDate) || fallbackDate;
  const nextTimeDigits = (splitObservedTimeDigits(nextTime).wholeDigits || fallbackTime).padEnd(6, "0").slice(0, 6);

  return (
    `${nextDateDigits.slice(0, 4)}.` +
    `${nextDateDigits.slice(4, 6)}.` +
    `${nextDateDigits.slice(6, 8)} ` +
    `${nextTimeDigits.slice(0, 2)}:` +
    `${nextTimeDigits.slice(2, 4)}:` +
    `${nextTimeDigits.slice(4, 6)}`
  );
}

function replaceObservedXmlAttributePreservingLength(xmlText, tagName, attributeName, nextValue, formatter) {
  const pattern = new RegExp(`(<${tagName}\\b[^>]*\\b${attributeName}=")([^"]*)(")`);
  const match = pattern.exec(xmlText);
  if (!match) {
    throw new Error(`Unable to locate <${tagName}> ${attributeName} attribute for in-place replacement.`);
  }

  const currentValue = match[2];
  const replacement = formatter(currentValue, nextValue);
  if (Buffer.byteLength(replacement, "utf8") !== Buffer.byteLength(currentValue, "utf8")) {
    throw new Error(
      `Refusing to change XML attribute length for <${tagName} ${attributeName}>: ` +
        `${Buffer.byteLength(currentValue, "utf8")} -> ${Buffer.byteLength(replacement, "utf8")}`
    );
  }

  return xmlText.replace(pattern, `$1${replacement}$3`);
}

function replaceNthObservedXmlTagPreservingLength(xmlText, tagName, occurrenceIndex, nextValue, formatter) {
  const pattern = new RegExp(`(<${tagName}>)([^<]*)(</${tagName}>)`, "g");
  let matchIndex = 0;
  let replaced = false;
  const updated = xmlText.replace(pattern, (fullMatch, prefix, currentValue, suffix) => {
    if (matchIndex !== occurrenceIndex) {
      matchIndex += 1;
      return fullMatch;
    }

    matchIndex += 1;
    replaced = true;
    const replacement = formatter(currentValue, nextValue);
    if (Buffer.byteLength(replacement, "utf8") !== Buffer.byteLength(currentValue, "utf8")) {
      throw new Error(
        `Refusing to change XML tag length for <${tagName}> occurrence ${occurrenceIndex}: ` +
          `${Buffer.byteLength(currentValue, "utf8")} -> ${Buffer.byteLength(replacement, "utf8")}`
      );
    }
    return `${prefix}${replacement}${suffix}`;
  });

  if (!replaced) {
    throw new Error(`Unable to locate <${tagName}> occurrence ${occurrenceIndex} for in-place replacement.`);
  }

  return updated;
}

function replaceObservedXmlTagListPreservingLength(xmlText, tagName, nextValues, formatter) {
  const pattern = new RegExp(`(<${tagName}>)([^<]*)(</${tagName}>)`, "g");
  let matchIndex = 0;
  const updated = xmlText.replace(pattern, (fullMatch, prefix, currentValue, suffix) => {
    if (matchIndex >= nextValues.length) {
      return fullMatch;
    }

    const replacement = formatter(currentValue, nextValues[matchIndex]);
    if (Buffer.byteLength(replacement, "utf8") !== Buffer.byteLength(currentValue, "utf8")) {
      throw new Error(
        `Refusing to change XML tag length for <${tagName}> occurrence ${matchIndex}: ` +
          `${Buffer.byteLength(currentValue, "utf8")} -> ${Buffer.byteLength(replacement, "utf8")}`
      );
    }
    matchIndex += 1;
    return `${prefix}${replacement}${suffix}`;
  });

  if (matchIndex !== nextValues.length) {
    throw new Error(`Unable to locate ${nextValues.length} <${tagName}> tags for in-place replacement.`);
  }

  return updated;
}

function rewriteObservedProjectDateInPlace(projectXmlBuffer, sourceRecord) {
  const xmlText = projectXmlBuffer.toString("utf8");
  const updated = replaceObservedXmlAttributePreservingLength(
    xmlText,
    "project",
    "date",
    {
      studyDate: sourceRecord.studyDate,
      studyTime: sourceRecord.studyTime,
    },
    (currentValue, replacement) =>
      formatObservedProjectDateLike(currentValue, replacement.studyDate, replacement.studyTime)
  );
  return Buffer.from(updated, "utf8");
}

function rewriteObservedDicomInfoDatesInPlace(dicomXmlBuffer, selectedRecords) {
  const first = selectedRecords[0] || {};
  let xmlText = dicomXmlBuffer.toString("utf8");
  xmlText = replaceNthObservedXmlTagPreservingLength(
    xmlText,
    "Date",
    0,
    first.studyDate || "",
    formatObservedDateLike
  );
  xmlText = replaceNthObservedXmlTagPreservingLength(
    xmlText,
    "Time",
    0,
    first.studyTime || "",
    formatObservedTimeLike
  );
  xmlText = replaceNthObservedXmlTagPreservingLength(
    xmlText,
    "Date",
    1,
    first.seriesDate || first.studyDate || "",
    formatObservedDateLike
  );
  xmlText = replaceNthObservedXmlTagPreservingLength(
    xmlText,
    "Time",
    1,
    first.seriesTime || first.studyTime || "",
    formatObservedTimeLike
  );
  xmlText = replaceObservedXmlTagListPreservingLength(
    xmlText,
    "ImageDate",
    selectedRecords.map((record) => record.contentDate || record.seriesDate || record.studyDate || ""),
    formatObservedDateLike
  );
  xmlText = replaceObservedXmlTagListPreservingLength(
    xmlText,
    "ImageTime",
    selectedRecords.map((record) => record.contentTime || record.seriesTime || record.studyTime || ""),
    formatObservedTimeLike
  );
  return Buffer.from(xmlText, "utf8");
}

function rewriteObservedDicomFixedLengthDateTags(data, record) {
  if (data.length < 132 || data.toString("ascii", 128, 132) !== "DICM") {
    throw new Error("Expected a DICOM Part 10 file.");
  }

  let offset = 132;
  let transferSyntax = DEFAULT_TRANSFER_SYNTAX;
  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);
    if (group === 0x0002 && element === 0x0010) {
      transferSyntax = trimBinaryString(data.subarray(valueStart, valueStart + length));
    }
    offset = nextOffset;
  }

  if (transferSyntax !== DEFAULT_TRANSFER_SYNTAX) {
    throw new Error(
      `Observed template metadata refresh currently only supports ${DEFAULT_TRANSFER_SYNTAX}, got ${transferSyntax}.`
    );
  }

  const replacements = new Map([
    ["0008,0020", (currentValue) => formatObservedDateLike(currentValue, record.studyDate)],
    ["0008,0021", (currentValue) => formatObservedDateLike(currentValue, record.seriesDate || record.studyDate)],
    ["0008,0023", (currentValue) =>
      formatObservedDateLike(currentValue, record.contentDate || record.seriesDate || record.studyDate)],
    ["0008,0030", (currentValue) => formatObservedTimeLike(currentValue, record.studyTime)],
    ["0008,0031", (currentValue) => formatObservedTimeLike(currentValue, record.seriesTime || record.studyTime)],
    ["0008,0033", (currentValue) =>
      formatObservedTimeLike(currentValue, record.contentTime || record.seriesTime || record.studyTime)],
  ]);

  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group === 0x7fe0 && element === 0x0010) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);
    const tagKey = formatDicomTag(group, element);
    const formatter = replacements.get(tagKey);
    if (formatter) {
      const currentValue = decodeObservedDicomValue(vr, data.subarray(valueStart, valueStart + length), true);
      const replacement = formatter(currentValue);
      const encoded = encodeObservedDicomValue(vr, replacement, true);
      if (encoded.length > length) {
        throw new Error(
          `Refusing to grow DICOM tag ${tagKey} from ${length} to ${encoded.length} bytes during in-place refresh.`
        );
      }

      const padded = Buffer.alloc(length, 0x20);
      encoded.copy(padded);
      padded.copy(data, valueStart);
    }

    offset = nextOffset;
  }
}

function buildObservedDicomInfoXml({ templateDicomXml, templateDicomPaths, selectedRecords }) {
  const defaults = readTemplateDicomDefaults(templateDicomXml);
  const first = selectedRecords[0] ?? {};
  const studyUid = first.studyInstanceUID || defaults.studyUid || "";
  // Keep the template series UID and internal path tree for now. Footer name ids,
  // record ordering, and segmentation references are still tied to the template.
  const seriesUid = defaults.seriesUid || path.posix.dirname(templateDicomPaths[0]) || "";
  const fullName = formatPersonName(first.patientName) || defaults.fullName;
  const patientId = first.patientId || defaults.patientId;
  const patientSex = first.patientSex || defaults.patientSex;
  const patientBirthDate = first.patientBirthDate || defaults.patientBirthDate;
  const studyDate = first.studyDate || defaults.studyDate;
  const studyTime = first.studyTime || defaults.studyTime;
  const studyDescription = first.studyDescription || defaults.studyDescription;
  // The observed sample stores a numeric-looking <Series><Description> rather than
  // a human-readable CT series description, so we currently prefer SeriesNumber.
  // This is an implementation guess, not a confirmed VitaWorks rule.
  const seriesDescription = first.seriesNumber || defaults.seriesDescription || first.seriesDescription || "";
  const seriesDate = first.seriesDate || first.studyDate || studyDate;
  const seriesTime = first.seriesTime || first.studyTime || studyTime;
  const modality = first.modality || defaults.modality || "CT";

  const lines = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push("<DicomInfo>");
  lines.push("  <PatientInfo>");
  lines.push(`    <FullName>${escapeXmlText(fullName)}</FullName>`);
  lines.push(`    <PID>${escapeXmlText(patientId)}</PID>`);
  lines.push(`    <Sex>${escapeXmlText(patientSex)}</Sex>`);
  lines.push(`    <Birthday>${escapeXmlText(patientBirthDate)}</Birthday>`);
  lines.push(`    <Study UID="${escapeXmlText(studyUid)}">`);
  lines.push(`      <Date>${escapeXmlText(studyDate)}</Date>`);
  lines.push(`      <Time>${escapeXmlText(studyTime)}</Time>`);
  lines.push(`      <Description>${escapeXmlText(studyDescription)}</Description>`);
  lines.push(`      <Series UID="${escapeXmlText(seriesUid)}">`);
  lines.push(`        <Description>${escapeXmlText(seriesDescription)}</Description>`);
  lines.push(`        <Date>${escapeXmlText(seriesDate)}</Date>`);
  lines.push(`        <Time>${escapeXmlText(seriesTime)}</Time>`);
  lines.push(`        <Modality>${escapeXmlText(modality)}</Modality>`);

  for (let index = 0; index < templateDicomPaths.length; index += 1) {
    const templateDicomPath = templateDicomPaths[index];
    const record = selectedRecords[index];
    const imageUid = path.posix.basename(templateDicomPath, ".dcm");
    const imageDate = record.contentDate || record.seriesDate || record.studyDate || seriesDate;
    const imageTime = record.contentTime || record.seriesTime || record.studyTime || seriesTime;
    const imageNumber = record.instanceNumber || String(index + 1);

    lines.push(`        <Image UID="${escapeXmlText(imageUid)}">`);
    lines.push(`          <Path>/${escapeXmlText(templateDicomPath)}</Path>`);
    lines.push(`          <SopClassUID>${escapeXmlText(record.sopClassUID || DEFAULT_SOP_CLASS_UID)}</SopClassUID>`);
    lines.push(`          <TransferSyntax>${escapeXmlText(record.transferSyntax || DEFAULT_TRANSFER_SYNTAX)}</TransferSyntax>`);
    lines.push(`          <ImageDate>${escapeXmlText(imageDate)}</ImageDate>`);
    lines.push(`          <ImageTime>${escapeXmlText(imageTime)}</ImageTime>`);
    lines.push(`          <ImageNumber>${escapeXmlText(imageNumber)}</ImageNumber>`);
    lines.push("        </Image>");
  }

  lines.push("      </Series>");
  lines.push("    </Study>");
  lines.push("  </PatientInfo>");
  lines.push("</DicomInfo>");
  return Buffer.from(`${lines.join("\n")}\n`, "utf8");
}

function updateObservedProjectName(projectXmlBuffer, projectName) {
  if (!projectName) {
    return projectXmlBuffer;
  }

  const text = projectXmlBuffer.toString("utf8");
  const updated = text.replace(/<project name="[^"]+"/, `<project name="${escapeXmlText(projectName)}"`);
  return Buffer.from(updated, "utf8");
}

function stripObservedSegmentationReferences(projectXmlBuffer) {
  const text = projectXmlBuffer.toString("utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const keptLines = text
    .split(/\r?\n/)
    .filter((line) => !line.includes("<segmentation path=") && !line.includes("<segments_display_order "));
  return Buffer.from(`${keptLines.join(eol)}${eol}`, "utf8");
}

function readObservedDicomPixelLayout(data) {
  if (data.length < 132 || data.toString("ascii", 128, 132) !== "DICM") {
    throw new Error("Expected a DICOM Part 10 file.");
  }

  let offset = 132;
  let transferSyntax = DEFAULT_TRANSFER_SYNTAX;
  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    if (group !== 0x0002) {
      break;
    }

    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);
    if (group === 0x0002 && element === 0x0010) {
      transferSyntax = trimBinaryString(data.subarray(valueStart, valueStart + length));
    }
    offset = nextOffset;
  }

  if (transferSyntax !== DEFAULT_TRANSFER_SYNTAX) {
    throw new Error(
      `Observed template-pixel replacement currently only supports ${DEFAULT_TRANSFER_SYNTAX}, got ${transferSyntax}.`
    );
  }

  let rows = 0;
  let columns = 0;
  let pixelOffset = -1;
  let pixelLength = -1;
  while (offset + 8 <= data.length) {
    const group = data.readUInt16LE(offset);
    const element = data.readUInt16LE(offset + 2);
    const vr = data.toString("ascii", offset + 4, offset + 6);
    const { length, valueStart, nextOffset } = readDicomExplicitLength(data, offset, vr, true);

    if (group === 0x0028 && element === 0x0010) {
      rows = data.readUInt16LE(valueStart);
    } else if (group === 0x0028 && element === 0x0011) {
      columns = data.readUInt16LE(valueStart);
    } else if (group === 0x7fe0 && element === 0x0010) {
      pixelOffset = valueStart;
      pixelLength = length;
      break;
    }

    offset = nextOffset;
  }

  if (!rows || !columns || pixelOffset < 0 || pixelLength < 0) {
    throw new Error("Unable to read DICOM rows, columns, and pixel data layout.");
  }

  return {
    rows,
    columns,
    pixelOffset,
    pixelLength,
    transferSyntax,
  };
}

function resampleObservedPixelData16(sourcePixels, sourceRows, sourceColumns, targetRows, targetColumns) {
  const result = Buffer.alloc(targetRows * targetColumns * 2);
  for (let y = 0; y < targetRows; y += 1) {
    const sourceY = Math.min(
      sourceRows - 1,
      Math.floor(((y + 0.5) * sourceRows) / targetRows)
    );
    for (let x = 0; x < targetColumns; x += 1) {
      const sourceX = Math.min(
        sourceColumns - 1,
        Math.floor(((x + 0.5) * sourceColumns) / targetColumns)
      );
      const sourceIndex = (sourceY * sourceColumns + sourceX) * 2;
      const targetIndex = (y * targetColumns + x) * 2;
      result[targetIndex] = sourcePixels[sourceIndex];
      result[targetIndex + 1] = sourcePixels[sourceIndex + 1];
    }
  }
  return result;
}

function replaceObservedDrcDicom({
  template,
  dicomSrc,
  dst,
  selectionMode = "truncate",
  startIndex = 0,
  projectName = "",
  stripSegmentation = false,
}) {
  const templateRoot = path.resolve(template);
  const dstRoot = path.resolve(dst);
  if (fs.existsSync(dstRoot)) {
    throw new Error(`Destination already exists: ${dstRoot}`);
  }

  const manifestPath = path.join(templateRoot, "_drc", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.format !== "vitaworks-observed-v1") {
    throw new Error(`Unsupported manifest format: ${manifest.format}`);
  }

  const templateDicomEntries = manifest.files.filter((entry) => entry.type === "dcm");
  const dicomInfoEntry = manifest.files.find((entry) => entry.type === "dicomInfoXml");
  const projectXmlEntry = manifest.files.find((entry) => entry.type === "projectXml");
  if (templateDicomEntries.length === 0 || !dicomInfoEntry || !projectXmlEntry) {
    throw new Error("Observed template is missing required DICOM XML or DICOM payload entries.");
  }

  const sourceRecords = listSortedSourceDicomRecords(dicomSrc);
  if (sourceRecords.length === 0) {
    throw new Error(`No DICOM Part 10 files found under ${path.resolve(dicomSrc)}.`);
  }

  const selectedRecords = selectSourceDicomRecords(
    sourceRecords,
    templateDicomEntries.length,
    selectionMode,
    startIndex
  );
  const templateSeriesUid = path.posix.dirname(templateDicomEntries[0].path);

  // This command intentionally does not touch footer name entries, record counts,
  // segmentation XML, or mesh payloads. The output is a "candidate DRC" meant for
  // VitaWorks probing, not a claim of full format generalization.
  fs.cpSync(templateRoot, dstRoot, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });

  for (let index = 0; index < templateDicomEntries.length; index += 1) {
    const targetPath = path.join(dstRoot, templateDicomEntries[index].path);
    const templateImageUid = path.posix.basename(templateDicomEntries[index].path, ".dcm");
    // VitaWorks appears to tie project metadata, internal DICOM series/image UIDs,
    // and on-disk file names together. We therefore rewrite copied source DICOMs so
    // the internal SeriesInstanceUID and SOPInstanceUID match the template slot.
    rewriteObservedDicomUids({
      src: selectedRecords[index].path,
      dst: targetPath,
      seriesInstanceUID: templateSeriesUid,
      sopInstanceUID: templateImageUid,
    });
  }

  const templateDicomXml = fs.readFileSync(path.join(templateRoot, dicomInfoEntry.path), "utf8");
  const rebuiltDicomXml = buildObservedDicomInfoXml({
    templateDicomXml,
    templateDicomPaths: templateDicomEntries.map((entry) => entry.path),
    selectedRecords,
  });
  fs.writeFileSync(path.join(dstRoot, dicomInfoEntry.path), rebuiltDicomXml);

  if (projectName) {
    const projectXmlPath = path.join(dstRoot, projectXmlEntry.path);
    const updatedProjectXml = updateObservedProjectName(fs.readFileSync(projectXmlPath), projectName);
    fs.writeFileSync(projectXmlPath, updatedProjectXml);
  }

  if (stripSegmentation) {
    const projectXmlPath = path.join(dstRoot, projectXmlEntry.path);
    const strippedProjectXml = stripObservedSegmentationReferences(fs.readFileSync(projectXmlPath));
    fs.writeFileSync(projectXmlPath, strippedProjectXml);
  }

  const selectionReport = {
    format: "vitaworks-observed-replace-dicom-v1",
    templateRoot,
    dicomSourceRoot: path.resolve(dicomSrc),
    selectionMode,
    startIndex,
    templateDicomCount: templateDicomEntries.length,
    availableSourceDicomCount: sourceRecords.length,
    stripSegmentation,
    selectedSourceFiles: selectedRecords.map((record, index) => ({
      slot: index,
      sourcePath: record.path,
      templatePath: templateDicomEntries[index].path,
      instanceNumber: record.instanceNumber,
      imagePositionPatient: record.imagePositionPatient,
      seriesInstanceUID: record.seriesInstanceUID,
    })),
  };
  const reportPath = path.join(dstRoot, "_drc", "candidate-dicom-replacement.json");
  fs.writeFileSync(reportPath, Buffer.from(`${JSON.stringify(selectionReport, null, 2)}\n`, "utf8"));

  return {
    root: dstRoot,
    reportPath,
    sourceDicomCount: sourceRecords.length,
    selectedDicomCount: selectedRecords.length,
    templateDicomCount: templateDicomEntries.length,
    truncated: selectionMode === "truncate" && sourceRecords.length !== selectedRecords.length,
  };
}

function replaceObservedDrcTemplatePixels({
  template,
  dicomSrc,
  dst,
  selectionMode = "truncate",
  startIndex = 0,
  refreshDates = false,
}) {
  const templateRoot = path.resolve(template);
  const dstRoot = path.resolve(dst);
  if (fs.existsSync(dstRoot)) {
    throw new Error(`Destination already exists: ${dstRoot}`);
  }

  const manifestPath = path.join(templateRoot, "_drc", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.format !== "vitaworks-observed-v1") {
    throw new Error(`Unsupported manifest format: ${manifest.format}`);
  }

  const templateDicomEntries = manifest.files.filter((entry) => entry.type === "dcm");
  const dicomInfoEntry = manifest.files.find((entry) => entry.type === "dicomInfoXml");
  const projectXmlEntry = manifest.files.find((entry) => entry.type === "projectXml");
  if (templateDicomEntries.length === 0) {
    throw new Error("Observed template is missing DICOM payload entries.");
  }
  if (refreshDates && (!dicomInfoEntry || !projectXmlEntry)) {
    throw new Error("Observed template is missing project.xml or DICOM.xml for metadata refresh.");
  }

  const sourceRecords = listSortedSourceDicomRecords(dicomSrc);
  if (sourceRecords.length === 0) {
    throw new Error(`No DICOM Part 10 files found under ${path.resolve(dicomSrc)}.`);
  }

  const selectedRecords = selectSourceDicomRecords(
    sourceRecords,
    templateDicomEntries.length,
    selectionMode,
    startIndex
  );

  // Important reverse-engineering finding:
  // VitaWorks accepts in-place pixel edits when each template DICOM keeps the same
  // byte length, but rejects otherwise-valid candidates once a slot grows or shrinks.
  // This path therefore preserves the template DICOM layout and overwrites only
  // PixelData after resampling source slices into the template dimensions.
  // refreshDates extends that same constraint to metadata: only fixed-length text
  // fields are rewritten in place, because we do not yet know whether VitaWorks
  // tolerates project XML or DICOM slot size changes in a generalized candidate.
  fs.cpSync(templateRoot, dstRoot, {
    recursive: true,
    force: false,
    errorOnExist: true,
  });

  for (let index = 0; index < templateDicomEntries.length; index += 1) {
    const templatePath = path.join(dstRoot, templateDicomEntries[index].path);
    const templateData = fs.readFileSync(templatePath);
    const sourceData = fs.readFileSync(selectedRecords[index].path);

    const templateLayout = readObservedDicomPixelLayout(templateData);
    const sourceLayout = readObservedDicomPixelLayout(sourceData);
    const sourcePixels = sourceData.subarray(
      sourceLayout.pixelOffset,
      sourceLayout.pixelOffset + sourceLayout.pixelLength
    );
    const resizedPixels = resampleObservedPixelData16(
      sourcePixels,
      sourceLayout.rows,
      sourceLayout.columns,
      templateLayout.rows,
      templateLayout.columns
    );

    if (resizedPixels.length !== templateLayout.pixelLength) {
      throw new Error(
        `Template pixel slot mismatch for ${templateDicomEntries[index].path}: ` +
          `${resizedPixels.length} vs ${templateLayout.pixelLength}`
      );
    }

    resizedPixels.copy(templateData, templateLayout.pixelOffset);
    if (refreshDates) {
      rewriteObservedDicomFixedLengthDateTags(templateData, selectedRecords[index]);
    }
    fs.writeFileSync(templatePath, templateData);
  }

  if (refreshDates) {
    const projectXmlPath = path.join(dstRoot, projectXmlEntry.path);
    const refreshedProjectXml = rewriteObservedProjectDateInPlace(
      fs.readFileSync(projectXmlPath),
      selectedRecords[0]
    );
    fs.writeFileSync(projectXmlPath, refreshedProjectXml);

    const dicomXmlPath = path.join(dstRoot, dicomInfoEntry.path);
    const refreshedDicomXml = rewriteObservedDicomInfoDatesInPlace(
      fs.readFileSync(dicomXmlPath),
      selectedRecords
    );
    fs.writeFileSync(dicomXmlPath, refreshedDicomXml);
  }

  const report = {
    format: refreshDates
      ? "vitaworks-observed-template-pixels-v2"
      : "vitaworks-observed-template-pixels-v1",
    templateRoot,
    dicomSourceRoot: path.resolve(dicomSrc),
    selectionMode,
    startIndex,
    refreshDates,
    templateDicomCount: templateDicomEntries.length,
    availableSourceDicomCount: sourceRecords.length,
    selectedSourceFiles: selectedRecords.map((record, index) => ({
      slot: index,
      sourcePath: record.path,
      templatePath: templateDicomEntries[index].path,
      instanceNumber: record.instanceNumber,
      imagePositionPatient: record.imagePositionPatient,
      seriesInstanceUID: record.seriesInstanceUID,
    })),
  };
  const reportPath = path.join(dstRoot, "_drc", "candidate-template-pixels.json");
  fs.writeFileSync(reportPath, Buffer.from(`${JSON.stringify(report, null, 2)}\n`, "utf8"));

  return {
    root: dstRoot,
    reportPath,
    sourceDicomCount: sourceRecords.length,
    selectedDicomCount: selectedRecords.length,
    templateDicomCount: templateDicomEntries.length,
    truncated: selectionMode === "truncate" && sourceRecords.length !== selectedRecords.length,
  };
}

function buildObservedChunkPaths({ topProject, segmentationProject, dicomInfo }) {
  const topProjectText = topProject.toString("utf8").trim();
  const segmentationProjectText = segmentationProject.toString("utf8").trim();
  const dicomInfoText = dicomInfo.toString("utf8").trim();

  const segmentationMatch = topProjectText.match(/<segmentation path="([^"]+)"/);
  if (!segmentationMatch) {
    throw new Error("Unable to read segmentation project path from top-level project XML.");
  }

  const segmentationProjectPath = segmentationMatch[1];
  const segmentationRoot = path.posix.dirname(segmentationProjectPath);

  const meshPaths = [];
  // Mesh paths are sourced from the top-level project XML because footer names are
  // not yet decoded well enough to rebuild the directory tree from footer alone.
  const segmentationRegex =
    /<segmentation path="([^"]+)">[\s\S]*?<mesh file="([^"]+)">/g;
  let segmentationHit = segmentationRegex.exec(segmentationProjectText);
  while (segmentationHit) {
    meshPaths.push(path.posix.join(segmentationRoot, segmentationHit[1], segmentationHit[2]));
    segmentationHit = segmentationRegex.exec(segmentationProjectText);
  }

  const dicomPaths = [];
  const imagePathRegex = /<Path>\/([^<]+)<\/Path>/g;
  let imagePathHit = imagePathRegex.exec(dicomInfoText);
  while (imagePathHit) {
    dicomPaths.push(imagePathHit[1]);
    imagePathHit = imagePathRegex.exec(dicomInfoText);
  }

  return {
    segmentationProjectPath,
    meshPaths,
    dicomPaths,
  };
}

function findFooterRecordOffset(footer, storedOffset, storedSize) {
  const offsetBytes = Buffer.alloc(8);
  offsetBytes.writeBigUInt64BE(BigInt(storedOffset));
  const sizeBytes = Buffer.alloc(8);
  sizeBytes.writeBigUInt64BE(BigInt(storedSize));

  const matches = [];
  let cursor = 0;
  while (cursor < footer.length) {
    const hit = footer.indexOf(offsetBytes, cursor);
    if (hit === -1) {
      break;
    }
    const recordStart = hit - 8;
    if (
      recordStart >= 0 &&
      recordStart + FOOTER_RECORD_SIZE <= footer.length &&
      // The extra zero checks here are part of the observed 36-byte record shape.
      // They intentionally constrain matching so we do not accidentally lock onto a
      // random 8-byte payload that happens to equal storedOffset.
      footer.subarray(hit + 8, hit + 16).equals(sizeBytes) &&
      footer.subarray(hit + 16, hit + 24).equals(Buffer.alloc(8)) &&
      footer.subarray(hit + 24, hit + 28).equals(Buffer.alloc(4))
    ) {
      matches.push(recordStart);
    }
    cursor = hit + 1;
  }

  if (matches.length !== 1) {
    throw new Error(
      `Unable to uniquely identify footer record for logical offset ${storedOffset} and size ${storedSize}.`
    );
  }

  return matches[0];
}

function ensureDir(targetPath) {
  fs.mkdirSync(targetPath, { recursive: true });
}

function writeFile(targetPath, payload) {
  ensureDir(path.dirname(targetPath));
  fs.writeFileSync(targetPath, payload);
}

function unpackObservedDrc({ src, dst }) {
  const parsed = parseObservedDrc(src);
  const root = path.resolve(dst);
  ensureDir(root);

  for (const chunk of parsed.chunkDescriptors) {
    writeFile(path.join(root, chunk.path), chunk.payload);
  }

  const metaDir = path.join(root, "_drc");
  ensureDir(metaDir);
  writeFile(path.join(metaDir, "header.bin"), parsed.header);
  writeFile(path.join(metaDir, "footer.bin"), parsed.footer);
  writeFile(
    path.join(metaDir, "footer-structure.json"),
    Buffer.from(`${JSON.stringify(buildObservedStructureReport(parsed).footerStructure, null, 2)}\n`, "utf8")
  );

  const manifest = {
    format: "vitaworks-observed-v1",
    sourcePath: path.resolve(src),
    headerFile: "_drc/header.bin",
    footerFile: "_drc/footer.bin",
    footerStructureFile: "_drc/footer-structure.json",
    headerSize: HEADER_SIZE,
    separatorSize: SEPARATOR_SIZE,
    files: parsed.chunkDescriptors.map((chunk) => ({
      type: chunk.type,
      path: chunk.path,
      storedOffset: chunk.storedOffset,
      storedSize: chunk.storedSize,
      footerRecordOffset: chunk.footerRecordOffset,
    })),
  };

  writeFile(path.join(metaDir, "manifest.json"), Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"));

  return {
    root,
    fileCount: parsed.chunkDescriptors.length,
  };
}

function packObservedDrc({ src, out }) {
  const root = path.resolve(src);
  const manifestPath = path.join(root, "_drc", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (manifest.format !== "vitaworks-observed-v1") {
    throw new Error(`Unsupported manifest format: ${manifest.format}`);
  }

  const header = fs.readFileSync(path.join(root, manifest.headerFile));
  const footer = Buffer.from(fs.readFileSync(path.join(root, manifest.footerFile)));

  const files = manifest.files.map((entry) => ({
    ...entry,
    payload: fs.readFileSync(path.join(root, entry.path)),
  }));

  let cursor = header.length;
  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    // Recompute logical offsets from physical layout on every pack. This keeps the
    // footer record table in sync even when XML or DICOM payload sizes change.
    const logicalOffset = cursor - LOGICAL_OFFSET_BASE;
    const recordOffset = file.footerRecordOffset;

    footer.writeBigUInt64BE(BigInt(logicalOffset), recordOffset + 8);
    footer.writeBigUInt64BE(BigInt(file.payload.length), recordOffset + 16);

    cursor += file.payload.length;
    if (index + 1 < files.length) {
      cursor += SEPARATOR_SIZE;
    }
  }

  const assembled = [header];
  for (let index = 0; index < files.length; index += 1) {
    assembled.push(files[index].payload);
    const next = files[index + 1] || { payload: footer };
    assembled.push(buildSeparator(next.payload.length));
  }
  assembled.push(footer);

  const output = Buffer.concat(assembled);
  const outputPath = path.resolve(out);
  ensureDir(path.dirname(outputPath));
  fs.writeFileSync(outputPath, output);

  return {
    outputPath,
    fileCount: files.length,
    byteLength: output.length,
  };
}

function buildSeparator(nextPayloadSize) {
  const separator = Buffer.alloc(SEPARATOR_SIZE, 0xff);
  separator.writeBigUInt64LE(BigInt(nextPayloadSize), 8);
  return separator;
}

module.exports = {
  FOOTER_ROOT_PREFIX_SIZE,
  HEADER_SIZE,
  LOGICAL_OFFSET_BASE,
  SEPARATOR_SIZE,
  buildObservedStructureReport,
  buildObservedChunkPaths,
  buildObservedDicomInfoXml,
  packObservedDrc,
  parseObservedDrc,
  parseObservedFooterNameEntries,
  parseObservedFooterRecordEntries,
  parseObservedFooterStructure,
  replaceObservedDrcDicom,
  replaceObservedDrcTemplatePixels,
  stripObservedSegmentationReferences,
  unpackObservedDrc,
};
