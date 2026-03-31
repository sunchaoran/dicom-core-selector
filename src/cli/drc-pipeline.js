"use strict";

const { extractCoreDicomSeries } = require("../index");
const { createObservedDrcFromOutput, DEFAULT_OBSERVED_TEMPLATE_ROOT } = require("../drc/from-output");
const { parseDrcPipelineArgs } = require("./parse-drc-pipeline-args");
const { createCliProgressRenderer } = require("./progress");

function executeDrcPipeline({ extractArgs, drcArgs, onProgress }) {
  if (extractArgs.dryRun) {
    throw new Error("Cannot generate a DRC candidate in --dry-run mode.");
  }

  const extractResult = extractCoreDicomSeries({
    ...extractArgs,
    onProgress,
  });
  const drcResult = createObservedDrcFromOutput({
    outputRoot: extractResult.outputRoot,
    template: drcArgs.template || DEFAULT_OBSERVED_TEMPLATE_ROOT,
    role: drcArgs.role || "primary",
    seriesNumber: drcArgs.seriesNumber || "",
    seriesFolder: drcArgs.seriesFolder || "",
    mode: drcArgs.mode || "replace-dicom",
    selectionMode: drcArgs.selectionMode || "truncate",
    startIndex: Number.isFinite(drcArgs.startIndex) ? drcArgs.startIndex : 0,
    refreshDates: Boolean(drcArgs.refreshDates),
    stripSegmentation: Boolean(drcArgs.stripSegmentation),
    dst: drcArgs.drcUnpackDst || "",
    out: drcArgs.drcOut || "",
    projectName: drcArgs.projectName || "",
  });

  return {
    extractResult,
    drcResult,
  };
}

function runDrcPipelineCli(argv = process.argv.slice(2)) {
  const progress = createCliProgressRenderer();

  try {
    const parsed = parseDrcPipelineArgs(argv);
    if (parsed.help) {
      printDrcPipelineHelp();
      process.exit(0);
    }

    const result = executeDrcPipeline({
      extractArgs: parsed.extractArgs,
      drcArgs: parsed.drcArgs,
      onProgress: progress.update,
    });
    progress.finish();
    printExtractionSummary(result.extractResult);
    printDrcSummary(result.drcResult);
  } catch (error) {
    progress.finish();
    console.error(error instanceof Error ? error.message : String(error));
    if (error && typeof error === "object" && error.runLogPath) {
      console.error(`Run log: ${error.runLogPath}`);
    }
    process.exit(1);
  }
}

function printExtractionSummary(result) {
  if (result.importInfo) {
    console.log(
      `${result.importInfo.reused ? "Reused imported dataset" : "Imported mounted dataset"}: ${result.importInfo.importedRoot}`
    );
    console.log(`Mounted source: ${result.importInfo.sourceRoot}`);
    console.log(`Import log: ${result.importInfo.logPath}`);
  }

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
}

function printDrcSummary(result) {
  console.log(`Selected retained series: ${result.selectedFolder}`);
  console.log(`DRC source directory: ${result.dicomSrc}`);
  console.log(`Candidate unpack directory: ${result.replacement.root}`);
  console.log(`Candidate DRC: ${result.packed.outputPath}`);
}

function printDrcPipelineHelp() {
  console.log(`Usage:
  dicom-core-to-drc (--src <dir> | --auto-import) --dst <dir> [extract options] [drc options]

Extract options:
  --auto-import                  Import mounted DICOM media into input/imports first
  --max-slice-thickness-mm <n>   Maximum retained slice thickness, default 1.25
  --exclude-keywords <items...>  Override excluded series keywords
  --primary-kernels <items...>   Override preferred primary kernels
  --overwrite                    Allow writing into an existing destination

DRC options:
  --template <dir>               Unpacked observed DRC template directory
  --role <name>                  Retained role to prefer, default primary
  --series-number <n>            Select a retained series by series number
  --series-folder <name>         Select a retained series by output directory name
  --mode replace-dicom|template-pixels
                                 Candidate generation strategy, default replace-dicom
  --selection-mode exact|truncate
                                 Source DICOM count policy, default truncate
  --start <n>                    Start index when truncating source DICOM slices
  --refresh-dates                In template-pixels mode, rewrite fixed-length date/time fields in place
  --strip-segmentation           Drop top-level segmentation references for a smaller probe candidate
  --project-name <name>          Override project.xml display name
  --drc-out <file>               Explicit output .drc file path
  --drc-unpack-dst <dir>         Explicit unpack workspace path before packing
  --help                         Show this help
`);
}

module.exports = {
  executeDrcPipeline,
  printDrcPipelineHelp,
  runDrcPipelineCli,
};
