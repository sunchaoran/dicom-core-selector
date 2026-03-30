"use strict";

const fs = require("fs");
const path = require("path");

const HEADER_SIZE = 0x1024;
const FOOTER_RECORD_SIZE = 36;
const SEPARATOR_SIZE = 16;
const LOGICAL_OFFSET_BASE = 0x1010;
const FOOTER_ROOT_PREFIX_SIZE = 10;
const XML_DECL = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>');
const PLY_MAGIC = Buffer.from("ply\nformat binary_little_endian 1.0\n");
const DICM_MAGIC = Buffer.from("DICM");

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
  packObservedDrc,
  parseObservedDrc,
  parseObservedFooterNameEntries,
  parseObservedFooterRecordEntries,
  parseObservedFooterStructure,
  unpackObservedDrc,
};
