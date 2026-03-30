"use strict";

const { extractCoreDicomSeries } = require("../index");
const { parseArgs } = require("./parse-args");

function runCli(argv = process.argv.slice(2)) {
  try {
    const parsed = parseArgs(argv);
    if (parsed.help) {
      printHelp();
      process.exit(0);
    }

    const result = extractCoreDicomSeries(parsed.args);

    console.log(`Scanned DICOM files: ${result.scannedFileCount}`);
    console.log(`Retained series: ${result.retained.length}`);
    for (const series of result.retained) {
      console.log(
        `  - ${series.role}: series ${series.seriesNumber} | ${series.seriesDescription} | ` +
          `${series.sliceThickness} mm | ${series.convolutionKernel} | ${series.files.length} files`
      );
    }
    console.log(`Excluded series: ${result.excluded.length}`);
    for (const series of result.excluded) {
      console.log(
        `  - excluded: series ${series.seriesNumber || "?"} | ${series.modality || "?"} | ` +
          `${series.seriesDescription || "n/a"} | ${series.exclusionReason}`
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

function printHelp() {
  console.log(`Usage:
  dicom-core-selector --src <dir> --dst <dir> [options]

Options:
  --max-slice-thickness-mm <n>   Maximum retained slice thickness, default 1.25
  --exclude-keywords <items...>  Override excluded series keywords
  --primary-kernels <items...>   Override preferred primary kernels
  --dry-run                      Analyze only, do not copy files
  --overwrite                    Allow writing into an existing destination
  --help                         Show this help
`);
}

module.exports = {
  printHelp,
  runCli,
};
