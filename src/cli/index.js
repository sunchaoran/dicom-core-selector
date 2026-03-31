"use strict";

const { extractCoreDicomSeries } = require("../index");
const { parseArgs } = require("./parse-args");
const { createCliProgressRenderer } = require("./progress");

function runCli(argv = process.argv.slice(2)) {
  const progress = createCliProgressRenderer();

  try {
    const parsed = parseArgs(argv);
    if (parsed.help) {
      printHelp();
      process.exit(0);
    }

    const result = extractCoreDicomSeries({
      ...parsed.args,
      onProgress: progress.update,
    });
    progress.finish();
    if (result.importInfo) {
      console.log(
        `${result.importInfo.reused ? "Reused imported dataset" : "Imported mounted dataset"}: ${result.importInfo.importedRoot}`
      );
      console.log(`Mounted source: ${result.importInfo.sourceRoot}`);
      console.log(`Import log: ${result.importInfo.logPath}`);
    }
    console.log(`${result.settings.dryRun ? "Planned output dataset" : "Output dataset"}: ${result.outputRoot}`);
    console.log(`Patient: ${result.datasetContext.patientName || "unknown"} (${result.datasetContext.patientBirthDate || "unknown"})`);
    console.log(
      `Study: ${(result.datasetContext.studyDate || "unknown") + " " + (result.datasetContext.studyTime || "unknown")} | ` +
        `${result.datasetContext.studyDescription || "unknown"}`
    );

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
    progress.finish();
    console.error(error instanceof Error ? error.message : String(error));
    if (error && typeof error === "object" && error.runLogPath) {
      console.error(`Run log: ${error.runLogPath}`);
    }
    process.exit(1);
  }
}

function printHelp() {
  console.log(`Usage:
  dicom-core-selector (--src <dir> | --auto-import) --dst <dir> [options]

Options:
  --auto-import                  Import mounted DICOM media into input/imports first
  --max-slice-thickness-mm <n>   Maximum retained slice thickness, default 1.25
  --exclude-keywords <items...>  Override excluded series keywords
  --primary-kernels <items...>   Override preferred primary kernels
  --dry-run                      Analyze only, do not copy files
  --overwrite                    Allow writing into an existing destination root
  --help                         Show this help
`);
}

module.exports = {
  printHelp,
  runCli,
};
