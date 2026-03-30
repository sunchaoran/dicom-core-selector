#!/usr/bin/env node

"use strict";

const { runDrcPipelineCli } = require("../src/cli/drc-pipeline");

runDrcPipelineCli(process.argv.slice(2));
