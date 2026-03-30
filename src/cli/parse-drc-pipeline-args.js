"use strict";

const { parseArgs } = require("./parse-args");

function parseDrcPipelineArgs(argv) {
  const drcArgs = {
    template: "",
    role: "primary",
    seriesNumber: "",
    seriesFolder: "",
    mode: "replace-dicom",
    selectionMode: "truncate",
    startIndex: 0,
    refreshDates: false,
    stripSegmentation: false,
    projectName: "",
    drcOut: "",
    drcUnpackDst: "",
  };
  const extractArgv = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === "--") {
      continue;
    }
    if (token === "--help" || token === "-h") {
      return { help: true, extractArgs: null, drcArgs };
    }
    if (token === "--template") {
      drcArgs.template = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--role") {
      drcArgs.role = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--series-number") {
      drcArgs.seriesNumber = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--series-folder") {
      drcArgs.seriesFolder = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--mode") {
      drcArgs.mode = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--selection-mode") {
      drcArgs.selectionMode = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--start") {
      drcArgs.startIndex = Number.parseInt(requireValue(argv, ++index, token), 10);
      if (!Number.isFinite(drcArgs.startIndex)) {
        throw new Error("Invalid value for --start");
      }
      continue;
    }
    if (token === "--refresh-dates") {
      drcArgs.refreshDates = true;
      continue;
    }
    if (token === "--strip-segmentation") {
      drcArgs.stripSegmentation = true;
      continue;
    }
    if (token === "--project-name") {
      drcArgs.projectName = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--drc-out") {
      drcArgs.drcOut = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--drc-unpack-dst") {
      drcArgs.drcUnpackDst = requireValue(argv, ++index, token);
      continue;
    }

    extractArgv.push(token);
  }

  const parsedExtract = parseArgs(extractArgv);
  return {
    help: parsedExtract.help,
    extractArgs: parsedExtract.args,
    drcArgs,
  };
}

function requireValue(argv, index, flagName) {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return value;
}

module.exports = {
  parseDrcPipelineArgs,
};
