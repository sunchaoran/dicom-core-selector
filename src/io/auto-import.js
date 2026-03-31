"use strict";

const crypto = require("node:crypto");
const fs = require("fs");
const path = require("path");
const { scanFiles } = require("./fs-utils");
const { detectMountedDataset } = require("./mounted-media-layouts");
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
  copyDataset(candidate, importedRoot, fingerprint.dataFiles, reporter);

  const metadata = {
    version: 2,
    volumeName: candidate.volumeName,
    sourceRoot: candidate.rootDir,
    importedAt: options.now.toISOString(),
    signature: fingerprint.signature,
    layoutId: candidate.layoutId,
    dataRelativePaths: candidate.dataRelativePaths,
    scanRootRelativePath: candidate.scanRootRelativePath,
    dataFileCount: fingerprint.dataFileCount,
    dataTotalBytes: fingerprint.dataTotalBytes,
    imageFileCount: fingerprint.dataFileCount,
    imageTotalBytes: fingerprint.dataTotalBytes,
  };

  fs.writeFileSync(path.join(importedRoot, IMPORT_METADATA_FILE), JSON.stringify(metadata, null, 2), "utf8");
  reporter.report({
    phase: "import-complete",
    message: `Imported mounted dataset into ${importedRoot}`,
  });

  return {
    importedRoot,
    scanRoot: resolveImportedScanRoot(importedRoot, candidate.scanRootRelativePath),
    imageDir: resolveImportedScanRoot(importedRoot, candidate.scanRootRelativePath),
    metadataPath: path.join(importedRoot, IMPORT_METADATA_FILE),
    reused: false,
    signature: fingerprint.signature,
    sourceRoot: candidate.rootDir,
    volumeName: candidate.volumeName,
    layoutId: candidate.layoutId,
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
    const dataset = detectMountedDataset(rootDir, entry.name);
    if (!dataset) {
      continue;
    }

    candidates.push(dataset);
  }

  return candidates.sort((left, right) => left.volumeName.localeCompare(right.volumeName));
}

function fingerprintDataset(dataset, reporter) {
  reporter.report({
    phase: "fingerprint",
    message: `Indexing files under ${dataset.dataRelativePaths.join(", ")}`,
  });
  const dataFiles = listDatasetFiles(dataset);
  reportProgress(reporter, {
    phase: "fingerprint",
    label: "Fingerprinting mounted dataset",
    current: 0,
    total: dataFiles.length,
    unit: "files",
  });
  let dataTotalBytes = 0;
  const inventory = [];

  for (let index = 0; index < dataFiles.length; index += 1) {
    const filePath = dataFiles[index];
    const stat = fs.statSync(filePath);
    const relativePath = path.relative(dataset.rootDir, filePath);
    dataTotalBytes += stat.size;
    inventory.push(`${relativePath}:${stat.size}`);
    reportProgress(reporter, {
      phase: "fingerprint",
      label: "Fingerprinting mounted dataset",
      current: index + 1,
      total: dataFiles.length,
      unit: "files",
    });
  }

  const sampleIndexes = sampleFileIndexes(dataFiles.length);
  const sampleHashes = sampleIndexes.map((index) => {
    const filePath = dataFiles[index];
    return `${path.relative(dataset.rootDir, filePath)}:${sha256File(filePath)}`;
  });

  const signature = sha256(
    [
      dataset.volumeName,
      dataset.layoutId,
      dataset.scanRootRelativePath,
      ...dataset.dataRelativePaths,
      sha256File(dataset.dicomdirPath),
      String(dataFiles.length),
      String(dataTotalBytes),
      ...inventory,
      ...sampleHashes,
    ].join("\n")
  );

  return {
    signature,
    dataFiles,
    dataFileCount: dataFiles.length,
    dataTotalBytes,
  };
}

function listDatasetFiles(dataset) {
  const dataFiles = [];

  for (const relativePath of dataset.dataRelativePaths) {
    const sourceDir = path.join(dataset.rootDir, relativePath);
    for (const filePath of scanFiles(sourceDir)) {
      dataFiles.push(filePath);
    }
  }

  return dataFiles.sort((left, right) => {
    const leftRelative = path.relative(dataset.rootDir, left);
    const rightRelative = path.relative(dataset.rootDir, right);
    return leftRelative.localeCompare(rightRelative);
  });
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

    const hydratedImport = hydrateImportedDataset(importedRoot, metadataPath, metadata);
    if (!hydratedImport) {
      continue;
    }

    return hydratedImport;
  }

  return null;
}

function hydrateImportedDataset(importedRoot, metadataPath, metadata) {
  const dicomdirPath = path.join(importedRoot, "DICOMDIR");
  if (!fs.existsSync(dicomdirPath) || !fs.statSync(dicomdirPath).isFile()) {
    return null;
  }

  const dataRelativePaths =
    Array.isArray(metadata.dataRelativePaths) && metadata.dataRelativePaths.length > 0
      ? metadata.dataRelativePaths.map((value) => String(value))
      : ["IMAGE"];

  for (const relativePath of dataRelativePaths) {
    const absolutePath = path.join(importedRoot, relativePath);
    if (!fs.existsSync(absolutePath)) {
      return null;
    }
  }

  const scanRoot = resolveImportedScanRoot(importedRoot, metadata.scanRootRelativePath ?? "IMAGE");
  if (!fs.existsSync(scanRoot) || !fs.statSync(scanRoot).isDirectory()) {
    return null;
  }

  return {
    importedRoot,
    scanRoot,
    imageDir: scanRoot,
    metadataPath,
    layoutId: String(metadata.layoutId || "image-dir"),
  };
}

function copyDataset(dataset, importedRoot, dataFiles, reporter) {
  fs.mkdirSync(importedRoot, { recursive: true });
  fs.copyFileSync(dataset.dicomdirPath, path.join(importedRoot, "DICOMDIR"));

  reportProgress(reporter, {
    phase: "copy-import",
    label: "Importing mounted dataset",
    current: 0,
    total: dataFiles.length,
    unit: "files",
  });

  for (let index = 0; index < dataFiles.length; index += 1) {
    const sourcePath = dataFiles[index];
    const relativePath = path.relative(dataset.rootDir, sourcePath);
    const targetPath = path.join(importedRoot, relativePath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
    reportProgress(reporter, {
      phase: "copy-import",
      label: "Importing mounted dataset",
      current: index + 1,
      total: dataFiles.length,
      unit: "files",
    });
  }
}

function resolveImportedScanRoot(importedRoot, scanRootRelativePath) {
  if (!scanRootRelativePath || scanRootRelativePath === ".") {
    return importedRoot;
  }

  return path.join(importedRoot, scanRootRelativePath);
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
