"use strict";

const fs = require("fs");
const path = require("path");

function detectMountedDataset(rootDir, volumeName) {
  const dicomdirPath = path.join(rootDir, "DICOMDIR");
  if (!isFile(dicomdirPath)) {
    return null;
  }

  const imageDirDataset = detectImageDirDataset(rootDir, volumeName, dicomdirPath);
  if (imageDirDataset) {
    return imageDirDataset;
  }

  const patientSeriesDataset = detectPatientSeriesDataset(rootDir, volumeName, dicomdirPath);
  if (patientSeriesDataset) {
    return patientSeriesDataset;
  }

  return null;
}

function detectImageDirDataset(rootDir, volumeName, dicomdirPath) {
  const imageDir = path.join(rootDir, "IMAGE");
  if (!isDirectory(imageDir)) {
    return null;
  }

  return createMountedDataset({
    layoutId: "image-dir",
    rootDir,
    volumeName,
    dicomdirPath,
    dataRelativePaths: ["IMAGE"],
    scanRootRelativePath: "IMAGE",
  });
}

function detectPatientSeriesDataset(rootDir, volumeName, dicomdirPath) {
  const patientDirs = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^PAT\d+$/i.test(entry.name))
    .filter((entry) => hasPatientSeriesTree(path.join(rootDir, entry.name)))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));

  if (patientDirs.length === 0) {
    return null;
  }

  return createMountedDataset({
    layoutId: "patient-series-tree",
    rootDir,
    volumeName,
    dicomdirPath,
    dataRelativePaths: patientDirs,
    scanRootRelativePath: ".",
  });
}

function createMountedDataset({ layoutId, rootDir, volumeName, dicomdirPath, dataRelativePaths, scanRootRelativePath }) {
  return {
    layoutId,
    rootDir,
    volumeName,
    dicomdirPath,
    dataRelativePaths: [...dataRelativePaths],
    scanRootRelativePath,
    scanRoot: path.resolve(rootDir, scanRootRelativePath),
    imageDir: path.resolve(rootDir, scanRootRelativePath),
  };
}

function hasPatientSeriesTree(patientDir) {
  for (const studyEntry of fs.readdirSync(patientDir, { withFileTypes: true })) {
    if (!studyEntry.isDirectory() || !/^STD\d+$/i.test(studyEntry.name)) {
      continue;
    }

    const studyDir = path.join(patientDir, studyEntry.name);
    for (const seriesEntry of fs.readdirSync(studyDir, { withFileTypes: true })) {
      if (!seriesEntry.isDirectory() || !/^SER\d+$/i.test(seriesEntry.name)) {
        continue;
      }

      const seriesDir = path.join(studyDir, seriesEntry.name);
      if (containsFile(seriesDir)) {
        return true;
      }
    }
  }

  return false;
}

function containsFile(dirPath) {
  return fs.readdirSync(dirPath, { withFileTypes: true }).some((entry) => entry.isFile());
}

function isDirectory(dirPath) {
  return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
}

function isFile(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
}

module.exports = {
  detectMountedDataset,
};
