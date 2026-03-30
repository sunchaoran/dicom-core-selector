"use strict";

const { DEFAULT_EXCLUDE_KEYWORDS, DEFAULT_PRIMARY_KERNELS } = require("../index");

function parseArgs(argv) {
  const args = {
    src: "",
    dst: "",
    autoImport: false,
    maxSliceThicknessMm: 1.25,
    excludeKeywords: [...DEFAULT_EXCLUDE_KEYWORDS],
    primaryKernels: [...DEFAULT_PRIMARY_KERNELS],
    dryRun: false,
    overwrite: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];

    if (token === "--") {
      continue;
    }
    if (token === "--help" || token === "-h") {
      return { args, help: true };
    }
    if (token === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (token === "--auto-import") {
      args.autoImport = true;
      continue;
    }
    if (token === "--overwrite") {
      args.overwrite = true;
      continue;
    }
    if (token === "--src") {
      args.src = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--dst") {
      args.dst = requireValue(argv, ++index, token);
      continue;
    }
    if (token === "--max-slice-thickness-mm") {
      args.maxSliceThicknessMm = Number(requireValue(argv, ++index, token));
      if (!Number.isFinite(args.maxSliceThicknessMm)) {
        throw new Error("Invalid value for --max-slice-thickness-mm");
      }
      continue;
    }
    if (token === "--exclude-keywords") {
      const values = readListValues(argv, index + 1);
      args.excludeKeywords = values.items;
      index = values.nextIndex - 1;
      continue;
    }
    if (token === "--primary-kernels") {
      const values = readListValues(argv, index + 1);
      args.primaryKernels = values.items.map((item) => item.toUpperCase());
      index = values.nextIndex - 1;
      continue;
    }

    throw new Error(`Unknown argument: ${token}`);
  }

  if (args.autoImport && args.src) {
    throw new Error("Do not combine --src with --auto-import.");
  }
  if (!args.dst || (!args.src && !args.autoImport)) {
    throw new Error("Provide --dst and either --src or --auto-import.");
  }

  return { args, help: false };
}

function readListValues(argv, startIndex) {
  const items = [];
  let index = startIndex;
  while (index < argv.length && !argv[index].startsWith("--")) {
    items.push(argv[index]);
    index += 1;
  }
  return { items, nextIndex: index };
}

function requireValue(argv, index, flagName) {
  const value = argv[index];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return value;
}

module.exports = {
  parseArgs,
};
