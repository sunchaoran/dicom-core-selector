"use strict";

const { formatNumber, parseFloatValue, safeInt } = require("../utils/values");

function classifySeries(summaries, maxSliceThicknessMm, excludeKeywords, primaryKernels) {
  const retained = [];
  const excluded = [];
  const kernelRank = new Map(primaryKernels.map((kernel, index) => [kernel.toUpperCase(), index]));

  for (const series of summaries) {
    const description = String(series.seriesDescription || "").toLowerCase();
    if (String(series.modality || "").toUpperCase() !== "CT") {
      series.exclusionReason = `modality=${series.modality || "unknown"}`;
      excluded.push(series);
      continue;
    }
    if (excludeKeywords.some((keyword) => description.includes(String(keyword).toLowerCase()))) {
      series.exclusionReason = "description keyword excluded";
      excluded.push(series);
      continue;
    }

    const thickness = parseFloatValue(series.sliceThickness);
    if (thickness === null) {
      series.exclusionReason = "missing slice thickness";
      excluded.push(series);
      continue;
    }
    if (thickness > maxSliceThicknessMm) {
      series.exclusionReason = `slice thickness ${formatNumber(thickness)} mm > ${formatNumber(maxSliceThicknessMm)} mm`;
      excluded.push(series);
      continue;
    }

    retained.push(series);
  }

  retained.sort((left, right) => compareSeries(left, right, kernelRank));

  if (retained.length > 0) {
    retained[0].role = "primary";
    for (const series of retained.slice(1)) {
      series.role = "auxiliary";
    }
  }

  return { retained, excluded };
}

function compareSeries(left, right, kernelRank) {
  const leftThickness = parseFloatValue(left.sliceThickness) ?? 999;
  const rightThickness = parseFloatValue(right.sliceThickness) ?? 999;
  if (leftThickness !== rightThickness) {
    return leftThickness - rightThickness;
  }

  const leftRank = kernelRank.get(String(left.convolutionKernel || "").toUpperCase()) ?? kernelRank.size + 100;
  const rightRank = kernelRank.get(String(right.convolutionKernel || "").toUpperCase()) ?? kernelRank.size + 100;
  if (leftRank !== rightRank) {
    return leftRank - rightRank;
  }

  if (left.files.length !== right.files.length) {
    return right.files.length - left.files.length;
  }

  return safeInt(left.seriesNumber) - safeInt(right.seriesNumber);
}

module.exports = {
  classifySeries,
};
