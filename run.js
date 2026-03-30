#!/usr/bin/env node

"use strict";

const { runCli } = require("./src/cli");

const argv = process.argv.slice(2);

runCli(
  argv.length === 0
    ? ["--auto-import", "--dst", "./output"]
    : argv
);
