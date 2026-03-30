#!/usr/bin/env node
"use strict";

const path = require("path");
const {
  createObservedDrcFromOutput,
  DEFAULT_OBSERVED_TEMPLATE_ROOT,
  DEFAULT_OUTPUT_ROOT,
} = require("../src/drc/from-output");
const {
  buildObservedStructureReport,
  packObservedDrc,
  parseObservedDrc,
  replaceObservedDrcDicom,
  replaceObservedDrcTemplatePixels,
  unpackObservedDrc,
} = require("../src/drc/observed-format");

function main(argv) {
  const [command, ...rest] = argv;
  const options = parseOptions(rest);

  if (command === "unpack") {
    if (!options.src || !options.dst) {
      throw new Error("Usage: observed-drc.js unpack --src <file.drc> --dst <directory>");
    }
    const result = unpackObservedDrc({
      src: options.src,
      dst: options.dst,
    });
    process.stdout.write(
      `Unpacked ${result.fileCount} files into ${path.resolve(result.root)}\n`
    );
    return;
  }

  if (command === "pack") {
    if (!options.src || !options.out) {
      throw new Error("Usage: observed-drc.js pack --src <directory> --out <file.drc>");
    }
    const result = packObservedDrc({
      src: options.src,
      out: options.out,
    });
    process.stdout.write(
      `Packed ${result.fileCount} files into ${path.resolve(result.outputPath)} (${result.byteLength} bytes)\n`
    );
    return;
  }

  if (command === "inspect") {
    if (!options.src) {
      throw new Error("Usage: observed-drc.js inspect --src <file.drc> [--out <report.json>]");
    }
    const parsed = parseObservedDrc(options.src);
    const report = buildObservedStructureReport(parsed);
    if (options.out) {
      require("fs").writeFileSync(path.resolve(options.out), `${JSON.stringify(report, null, 2)}\n`);
      process.stdout.write(`Wrote structure report to ${path.resolve(options.out)}\n`);
      return;
    }
    process.stdout.write(renderSummary(report));
    return;
  }

  if (command === "replace-dicom") {
    if (!options.template || !options["dicom-src"] || !options.dst) {
      throw new Error(
        "Usage: observed-drc.js replace-dicom --template <unpacked-template-dir> --dicom-src <directory> --dst <directory> [--selection-mode exact|truncate] [--start <n>] [--project-name <name>] [--strip-segmentation] [--out <file.drc>]"
      );
    }

    const replacement = replaceObservedDrcDicom({
      template: options.template,
      dicomSrc: options["dicom-src"],
      dst: options.dst,
      selectionMode: options["selection-mode"] || "truncate",
      startIndex: options.start ? parseIntegerOption(options.start, "--start") : 0,
      projectName: options["project-name"] || "",
      stripSegmentation: Boolean(options["strip-segmentation"]),
    });

    let outputLine = `Prepared candidate template at ${path.resolve(replacement.root)} using ${replacement.selectedDicomCount}/${replacement.sourceDicomCount} source DICOM files`;
    if (replacement.truncated) {
      outputLine += " (truncated)";
    }
    process.stdout.write(`${outputLine}\n`);
    process.stdout.write(`Selection report: ${path.resolve(replacement.reportPath)}\n`);

    if (options.out) {
      const packed = packObservedDrc({
        src: replacement.root,
        out: options.out,
      });
      process.stdout.write(
        `Packed candidate into ${path.resolve(packed.outputPath)} (${packed.byteLength} bytes)\n`
      );
    }
    return;
  }

  if (command === "replace-template-pixels") {
    if (!options.template || !options["dicom-src"] || !options.dst) {
      throw new Error(
        "Usage: observed-drc.js replace-template-pixels --template <unpacked-template-dir> --dicom-src <directory> --dst <directory> [--selection-mode exact|truncate] [--start <n>] [--refresh-dates] [--out <file.drc>]"
      );
    }

    const replacement = replaceObservedDrcTemplatePixels({
      template: options.template,
      dicomSrc: options["dicom-src"],
      dst: options.dst,
      selectionMode: options["selection-mode"] || "truncate",
      startIndex: options.start ? parseIntegerOption(options.start, "--start") : 0,
      refreshDates: Boolean(options["refresh-dates"]),
    });

    let outputLine = `Prepared template-pixel candidate at ${path.resolve(replacement.root)} using ${replacement.selectedDicomCount}/${replacement.sourceDicomCount} source DICOM files`;
    if (replacement.truncated) {
      outputLine += " (truncated)";
    }
    process.stdout.write(`${outputLine}\n`);
    process.stdout.write(`Selection report: ${path.resolve(replacement.reportPath)}\n`);

    if (options.out) {
      const packed = packObservedDrc({
        src: replacement.root,
        out: options.out,
      });
      process.stdout.write(
        `Packed candidate into ${path.resolve(packed.outputPath)} (${packed.byteLength} bytes)\n`
      );
    }
    return;
  }

  if (command === "from-output") {
    const result = createObservedDrcFromOutput({
      outputRoot: options["output-root"] || DEFAULT_OUTPUT_ROOT,
      template: options.template || DEFAULT_OBSERVED_TEMPLATE_ROOT,
      role: options.role || "primary",
      seriesNumber: options["series-number"] || "",
      seriesFolder: options["series-folder"] || "",
      mode: options.mode || "replace-dicom",
      selectionMode: options["selection-mode"] || "truncate",
      startIndex: options.start ? parseIntegerOption(options.start, "--start") : 0,
      refreshDates: Boolean(options["refresh-dates"]),
      dst: options.dst || "",
      out: options.out || "",
      projectName: options["project-name"] || "",
      stripSegmentation: Boolean(options["strip-segmentation"]),
    });

    process.stdout.write(`Summary: ${result.summaryPath}\n`);
    process.stdout.write(`Selected retained series: ${result.selectedFolder}\n`);
    process.stdout.write(`Source DICOM directory: ${result.dicomSrc}\n`);
    process.stdout.write(`Candidate unpack directory: ${path.resolve(result.replacement.root)}\n`);
    process.stdout.write(`Candidate DRC: ${path.resolve(result.packed.outputPath)} (${result.packed.byteLength} bytes)\n`);
    return;
  }

  throw new Error(
    "Usage:\n" +
      "  observed-drc.js unpack --src <file.drc> --dst <directory>\n" +
      "  observed-drc.js pack --src <directory> --out <file.drc>\n" +
      "  observed-drc.js inspect --src <file.drc> [--out <report.json>]\n" +
      "  observed-drc.js replace-dicom --template <unpacked-template-dir> --dicom-src <directory> --dst <directory> [--selection-mode exact|truncate] [--start <n>] [--project-name <name>] [--strip-segmentation] [--out <file.drc>]\n" +
      "  observed-drc.js replace-template-pixels --template <unpacked-template-dir> --dicom-src <directory> --dst <directory> [--selection-mode exact|truncate] [--start <n>] [--refresh-dates] [--out <file.drc>]\n" +
      "  observed-drc.js from-output [--output-root <directory>] [--template <unpacked-template-dir>] [--role primary|auxiliary] [--series-number <n>] [--series-folder <name>] [--mode replace-dicom|template-pixels] [--selection-mode exact|truncate] [--start <n>] [--refresh-dates] [--strip-segmentation] [--dst <directory>] [--out <file.drc>] [--project-name <name>]\n"
  );
}

function parseOptions(argv) {
  const options = {};
  const booleanFlags = new Set(["refresh-dates", "strip-segmentation"]);
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === "--") {
      continue;
    }
    if (!token.startsWith("--")) {
      continue;
    }
    const key = token.slice(2);
    if (booleanFlags.has(key)) {
      options[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Expected a value after ${token}`);
    }
    options[key] = value;
    index += 1;
  }
  return options;
}

function parseIntegerOption(value, label) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Expected an integer for ${label}, received ${value}.`);
  }
  return parsed;
}

function renderSummary(report) {
  const lines = [];
  lines.push(`header_size=${report.headerSize}`);
  lines.push(`footer_size=${report.footerSize}`);
  lines.push(`chunk_count=${report.chunkCount}`);
  lines.push(`file_type_counts=${JSON.stringify(report.fileTypeCounts)}`);
  lines.push(`footer.name_entry_count=${report.footer.nameEntryCount}`);
  lines.push(`footer.name_gap_counts=${JSON.stringify(report.footer.nameGapCounts)}`);
  lines.push(`footer.record_count=${report.footer.recordCount}`);
  lines.push(`footer.record_id_range=${report.footer.recordIdRange.min}-${report.footer.recordIdRange.max}`);
  lines.push(`footer.record_header_bytes=${report.footer.recordHeaderByteLength}`);
  lines.push(`footer.tail_bytes=${report.footer.tailByteLength}`);
  lines.push("");
  lines.push("first_name_entries:");
  for (const entry of report.footerStructure.nameEntries.slice(0, 8)) {
    lines.push(`  ${entry.offset}: id=${entry.id} gap=${entry.gapAfter} ${entry.name}`);
  }
  lines.push("");
  lines.push("last_name_entries:");
  for (const entry of report.footerStructure.nameEntries.slice(-8)) {
    lines.push(`  ${entry.offset}: id=${entry.id} gap=${entry.gapAfter} ${entry.name}`);
  }
  return `${lines.join("\n")}\n`;
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
