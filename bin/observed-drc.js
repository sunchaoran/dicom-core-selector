#!/usr/bin/env node
"use strict";

const path = require("path");
const { packObservedDrc, unpackObservedDrc } = require("../src/drc/observed-format");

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

  throw new Error(
    "Usage:\n" +
      "  observed-drc.js unpack --src <file.drc> --dst <directory>\n" +
      "  observed-drc.js pack --src <directory> --out <file.drc>\n"
  );
}

function parseOptions(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      continue;
    }
    const key = token.slice(2);
    const value = argv[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Expected a value after ${token}`);
    }
    options[key] = value;
    index += 1;
  }
  return options;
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
