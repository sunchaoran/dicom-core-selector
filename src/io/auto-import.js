"use strict";

const crypto = require("node:crypto");
const fs = require("fs");
const path = require("path");
const { scanFiles } = require("./fs-utils");
const { reportProgress } = require("./run-reporter");

const IMPORT_METADATA_FILE = ".import-metadata.json";

function resolveImportedDataset(options, reporter) {
  reporter.report({
    phase: "discover-media",
    message: `Scanning mounted media under ${options.volumesRoot}`,
  });
  const candidate = selectMountedDataset(options.volumesRoot, options.preferredVolumeName);
  reporter.report({
    phase: "discover-media",
    message: `Selected mounted dataset ${candidate.volumeName} from ${candidate.rootDir}`,
  });

  const fingerprint = fingerprintDataset(candidate, reporter);
  const existing = findExistingImport(options.importRoot, fingerprint.signature);
  if (existing) {
    reporter.report({
      phase: "reuse-import",
      message: `Reusing existing import at ${existing.importedRoot}`,
    });
    return {
      ...existing,
      reused: true,
      signature: fingerprint.signature,
      sourceRoot: candidate.rootDir,
      volumeName: candidate.volumeName,
    };
  }

  const importedRoot = createImportDirectory(options.importRoot, candidate.volumeName, options.now);
  reporter.report({
    phase: "prepare-import",
    message: `Creating imported dataset at ${importedRoot}`,
  });
  copyDataset(candidate, importedRoot, fingerprint.imageFiles, reporter);

  const metadata = {
    version: 1,
    volumeName: candidate.volumeName,
    sourceRoot: candidate.rootDir,
    importedAt: options.now.toISOString(),
    signature: fingerprint.signature,
    imageFileCount: fingerprint.imageFileCount,
    imageTotalBytes: fingerprint.imageTotalBytes,
  };

  fs.writeFileSync(path.join(importedRoot, IMPORT_METADATA_FILE), JSON.stringify(metadata, null, 2), "utf8");
  reporter.report({
    phase: "import-complete",
    message: `Imported mounted dataset into ${importedRoot}`,
  });

  return {
    importedRoot,
    imageDir: path.join(importedRoot, "IMAGE"),
    metadataPath: path.join(importedRoot, IMPORT_METADATA_FILE),
    reused: false,
    signature: fingerprint.signature,
    sourceRoot: candidate.rootDir,
    volumeName: candidate.volumeName,
  };
}

function selectMountedDataset(volumesRoot, preferredVolumeName) {
  const candidates = listMountedDatasets(volumesRoot);
  if (candidates.length === 0) {
    throw new Error(`No mounted DICOM media found under ${volumesRoot}`);
  }

  const preferred = candidates.find((candidate) => candidate.volumeName === preferredVolumeName);
  if (preferred) {
    return preferred;
  }

  if (candidates.length === 1) {
    return candidates[0];
  }

  throw new Error(
    `Multiple mounted DICOM media found: ${candidates.map((candidate) => candidate.volumeName).join(", ")}`
  );
}

function listMountedDatasets(volumesRoot) {
  if (!fs.existsSync(volumesRoot)) {
    return [];
  }

  const entries = fs.readdirSync(volumesRoot, { withFileTypes: true });
  const candidates = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const rootDir = path.join(volumesRoot, entry.name);
    const dicomdirPath = path.join(rootDir, "DICOMDIR");
    const imageDir = path.join(rootDir, "IMAGE");

    if (!fs.existsSync(dicomdirPath) || !fs.statSync(dicomdirPath).isFile()) {
      continue;
    }
    if (!fs.existsSync(imageDir) || !fs.statSync(imageDir).isDirectory()) {
      continue;
    }

    candidates.push({
      volumeName: entry.name,
      rootDir,
      dicomdirPath,
      imageDir,
    });
  }

  return candidates.sort((left, right) => left.volumeName.localeCompare(right.volumeName));
}

function fingerprintDataset(dataset, reporter) {
  reporter.report({
    phase: "fingerprint",
    message: `Indexing files under ${dataset.imageDir}`,
  });
  const imageFiles = [...scanFiles(dataset.imageDir)].sort((left, right) => left.localeCompare(right));
  reportProgress(reporter, {
    phase: "fingerprint",
    label: "Fingerprinting mounted dataset",
    current: 0,
    total: imageFiles.length,
    unit: "files",
  });
  let imageTotalBytes = 0;
  const inventory = [];

  for (let index = 0; index < imageFiles.length; index += 1) {
    const filePath = imageFiles[index];
    const stat = fs.statSync(filePath);
    const relativePath = path.relative(dataset.imageDir, filePath);
    imageTotalBytes += stat.size;
    inventory.push(`${relativePath}:${stat.size}`);
    reportProgress(reporter, {
      phase: "fingerprint",
      label: "Fingerprinting mounted dataset",
      current: index + 1,
      total: imageFiles.length,
      unit: "files",
    });
  }

  const sampleIndexes = sampleFileIndexes(imageFiles.length);
  const sampleHashes = sampleIndexes.map((index) => {
    const filePath = imageFiles[index];
    return `${path.relative(dataset.imageDir, filePath)}:${sha256File(filePath)}`;
  });

  const signature = sha256(
    [
      dataset.volumeName,
      sha256File(dataset.dicomdirPath),
      String(imageFiles.length),
      String(imageTotalBytes),
      ...inventory,
      ...sampleHashes,
    ].join("\n")
  );

  return {
    signature,
    imageFiles,
    imageFileCount: imageFiles.length,
    imageTotalBytes,
  };
}

function sampleFileIndexes(length) {
  const indexes = new Set();
  for (const index of [0, 1, 2, length - 3, length - 2, length - 1]) {
    if (index >= 0 && index < length) {
      indexes.add(index);
    }
  }
  return [...indexes].sort((left, right) => left - right);
}

function findExistingImport(importRoot, signature) {
  if (!fs.existsSync(importRoot)) {
    return null;
  }

  const entries = fs.readdirSync(importRoot, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const importedRoot = path.join(importRoot, entry.name);
    const metadataPath = path.join(importedRoot, IMPORT_METADATA_FILE);
    if (!fs.existsSync(metadataPath)) {
      continue;
    }

    let metadata;
    try {
      metadata = JSON.parse(fs.readFileSync(metadataPath, "utf8"));
    } catch {
      continue;
    }

    if (metadata.signature !== signature) {
      continue;
    }

    const imageDir = path.join(importedRoot, "IMAGE");
    const dicomdirPath = path.join(importedRoot, "DICOMDIR");
    if (!fs.existsSync(imageDir) || !fs.existsSync(dicomdirPath)) {
      continue;
    }

    return {
      importedRoot,
      imageDir,
      metadataPath,
    };
  }

  return null;
}

function copyDataset(dataset, importedRoot, imageFiles, reporter) {
  fs.mkdirSync(importedRoot, { recursive: true });
  fs.copyFileSync(dataset.dicomdirPath, path.join(importedRoot, "DICOMDIR"));
  const targetImageDir = path.join(importedRoot, "IMAGE");
  fs.mkdirSync(targetImageDir, { recursive: true });

  reportProgress(reporter, {
    phase: "copy-import",
    label: "Importing mounted dataset",
    current: 0,
    total: imageFiles.length,
    unit: "files",
  });

  for (let index = 0; index < imageFiles.length; index += 1) {
    const sourcePath = imageFiles[index];
    const relativePath = path.relative(dataset.imageDir, sourcePath);
    const targetPath = path.join(targetImageDir, relativePath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    reportProgress(reporter, {
      phase: "copy-import",
      label: "Importing mounted dataset",
      current: index + 1,
      total: imageFiles.length,
      unit: "files",
    });
  }
}

function createImportDirectory(importRoot, volumeName, now) {
  fs.mkdirSync(importRoot, { recursive: true });

  const baseName = `${sanitizeImportName(volumeName)}-${formatTimestamp(now)}`;
  let candidate = path.join(importRoot, baseName);
  let suffix = 2;

  while (fs.existsSync(candidate)) {
    candidate = path.join(importRoot, `${baseName}-${suffix}`);
    suffix += 1;
  }

  return candidate;
}

function sanitizeImportName(value) {
  return String(value)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "import";
}

function formatTimestamp(date) {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${year}${month}${day}-${hours}${minutes}${seconds}`;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function sha256File(filePath) {
  return sha256(fs.readFileSync(filePath));
}

module.exports = {
  IMPORT_METADATA_FILE,
  listMountedDatasets,
  resolveImportedDataset,
};
