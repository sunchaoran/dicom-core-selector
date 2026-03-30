# dicom-core-selector

A Node.js CLI for hospital DICOM export directories that extracts the core CT series better suited for thin-slice review and 3D reconstruction.

This project grew out of a real-world hospital media cleanup workflow. The goal is to separate reconstruction-ready thin-slice CT data from mixed exports that may also include Windows viewers, scout images, thick-slice reconstructions, and SR reports, so the retained series can be imported into [3D Slicer](https://github.com/Slicer/Slicer) or other cross-platform tools.

The selected output is intended to serve as cleaner input for the open-source [3D Slicer](https://github.com/Slicer/Slicer) project.

## Features

- Zero third-party runtime dependencies
- Reads standard DICOM Part 10 files directly
- Keeps only thin-slice CT series and filters out common non-core series automatically
- Marks retained series as `primary` or `auxiliary`
- Writes a human-readable `SELECTION_REPORT.md` and a machine-readable `series_summary.json`
- Exposes both a testable Node module and a CLI entry point

## Directory Conventions

- `input/`
  - Local raw hospital export directory, not part of the project source
- `output/`
  - Local derived-data directory, not part of the project source
- Both directories are git-ignored by default

## Project Structure

```text
.
├── bin/
│   └── dicom-core-selector.js
├── docs/
│   └── CORE_SELECTION_LOGIC.md
├── legacy/
│   └── extract-core-dicom-series.py
├── src/
│   ├── cli/
│   │   ├── index.js
│   │   └── parse-args.js
│   ├── dicom/
│   │   ├── constants.js
│   │   └── read-record.js
│   ├── io/
│   │   ├── fs-utils.js
│   │   └── report.js
│   ├── series/
│   │   ├── classify-series.js
│   │   └── group-series.js
│   ├── utils/
│   │   ├── series.js
│   │   └── values.js
│   └── index.js
├── test/
│   └── unit/
│       ├── cli.test.js
│       └── series.test.js
├── input/   # local raw export data, git-ignored
├── output/  # local derived data, git-ignored
├── run.js
├── package.json
├── README.md
└── README.en.md
```

Notes:

- `src/index.js`
  - Main public entry point
- `src/cli/`
  - CLI argument parsing and terminal output
- `src/dicom/`
  - DICOM metadata reading
- `src/series/`
  - Series grouping and selection rules
- `src/io/`
  - File scanning, copying, and report generation
- `src/utils/`
  - Pure utility helpers
- `bin/dicom-core-selector.js`
  - CLI bin entry
- `run.js`
  - Convenience entry at the repository root for local execution
- `legacy/extract-core-dicom-series.py`
  - Early Python version of the project, kept for reference

## Installation And Usage

### Run Directly

```bash
node ./bin/dicom-core-selector.js \
  --src input/IMAGE \
  --dst ./output \
  --dry-run
```

### Use The Compatibility Entry

```bash
node ./run.js \
  --src input/IMAGE \
  --dst ./output \
  --dry-run
```

### Use As A Global CLI

Run this in the project directory:

```bash
pnpm link --global
```

Then you can use:

```bash
dicom-core-selector --src input/IMAGE --dst ./output --dry-run
```

## Common Commands

### Analyze Only Without Copying Files

```bash
node ./bin/dicom-core-selector.js \
  --src input/IMAGE \
  --dst /tmp/dicom-core-check \
  --dry-run
```

### Write The Selected Series To A New Directory

```bash
node ./bin/dicom-core-selector.js \
  --src input/IMAGE \
  --dst ./output
```

### Allow Writing Into An Existing Destination Directory

```bash
node ./bin/dicom-core-selector.js \
  --src input/IMAGE \
  --dst ./output \
  --overwrite
```

## CLI Arguments

- `--src`
  - Source directory, typically a hospital-exported DICOM folder
- `--dst`
  - Destination directory where retained series are copied
- `--max-slice-thickness-mm`
  - Default: `1.25`
  - Keeps only thin-slice CT series at or below this thickness
- `--exclude-keywords`
  - Overrides the default exclusion keywords
- `--primary-kernels`
  - Overrides the default kernel priority order
- `--dry-run`
  - Analyzes only and does not copy files
- `--overwrite`
  - Allows writing into an existing destination directory

## Default Selection Logic

Default rules:

1. Keep only `CT`
2. Exclude `topogram`, `scout`, `localizer`, `dose report`, and `protocol`
3. Keep only thin-slice series with `SliceThickness <= 1.25 mm`
4. Prefer the kernel that is better suited as the main reconstruction input among retained thin-slice series
5. Keep the remaining thin-slice CT series as well, but label them as `auxiliary`

For details, see [docs/CORE_SELECTION_LOGIC.md](./docs/CORE_SELECTION_LOGIC.md).

## Output

The destination directory will contain:

- One folder per retained series
- `SELECTION_REPORT.md`
- `series_summary.json`

Folder naming pattern:

```text
CT_<slice-thickness>mm_<kernel>_<role>[_S<series-number>]
```

For example:

```text
CT_1.0mm_B30f_primary
CT_1.0mm_B70f_auxiliary_S4
```

## Use As A Library

```js
const { extractCoreDicomSeries } = require(".");

const result = extractCoreDicomSeries({
  src: "input/IMAGE",
  dst: "./output",
  dryRun: true,
});

console.log(result.retained.map((series) => ({
  seriesNumber: series.seriesNumber,
  description: series.seriesDescription,
  role: series.role,
})));
```

## Testing

```bash
pnpm test
```

Current test coverage includes:

- Grouping behavior for non-CT series
- Primary and auxiliary ranking for thin-slice CT series
- Output directory naming
- Helper functions for parsing DICOM text fields

## Suitable Use Cases

Good fit for:

- Cleaning up mixed hospital DICOM export directories
- Preparing cleaner input data for [3D Slicer](https://github.com/Slicer/Slicer), `Weasis`, `Horos`, and similar tools
- Extracting the actual reconstruction-ready thin-slice CT series from disc exports that also include viewers and reports

Not intended for:

- Replacing professional image reading or diagnosis
- Performing lung nodule detection or lesion classification directly
- Covering full medical workstation workflows for compressed transfer syntaxes, enhanced post-processing, or complex private series
