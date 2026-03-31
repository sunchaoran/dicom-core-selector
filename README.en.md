# dicom-core-selector

A Node.js CLI for hospital DICOM export directories that extracts the core CT series better suited for thin-slice review and 3D reconstruction.

This project grew out of a real-world hospital media cleanup workflow. The goal is to separate reconstruction-ready thin-slice CT data from mixed exports that may also include Windows viewers, scout images, thick-slice reconstructions, and SR reports, so the retained series can be imported into [3D Slicer](https://github.com/Slicer/Slicer) or other cross-platform tools.

The selected output is intended to serve as cleaner input for the open-source [3D Slicer](https://github.com/Slicer/Slicer) project.

## Features

- Zero third-party runtime dependencies
- Reads standard DICOM Part 10 files directly
- Keeps only thin-slice CT series and filters out common non-core series automatically
- Can auto-import mounted DICOM media into `input/imports/`
- Shows CLI progress bars for import and scan phases, and writes run logs under `input/imports/logs/`
- Marks retained series as `primary` or `auxiliary`
- Writes a human-readable `SELECTION_REPORT.md` and a machine-readable `series_summary.json`
- Exposes both a testable Node module and a CLI entry point

## Directory Conventions

- `input/`
  - Local raw hospital export directory, not part of the project source
  - When `--auto-import` is used, imported media is stored under `input/imports/<volume>-<timestamp>/`
  - Auto-import run logs are written to `input/imports/logs/auto-import-<timestamp>.log.ndjson`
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
│   │   ├── parse-args.js
│   │   └── progress.js
│   ├── dicom/
│   │   ├── constants.js
│   │   └── read-record.js
│   ├── io/
│   │   ├── auto-import.js
│   │   ├── fs-utils.js
│   │   ├── mounted-media-layouts.js
│   │   ├── report.js
│   │   └── run-reporter.js
│   ├── series/
│   │   ├── classify-series.js
│   │   └── group-series.js
│   ├── utils/
│   │   ├── series.js
│   │   └── values.js
│   └── index.js
├── test/
│   └── unit/
│       ├── auto-import.test.js
│       ├── cli.test.js
│       └── series.test.js
├── input/   # local raw export data, git-ignored
│   └── imports/   # imported mounted-media copies, git-ignored
│       └── logs/  # auto-import run logs, git-ignored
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

### Run Through A pnpm Script

The simplest default entry:

```bash
pnpm run extract
```

This defaults to auto-importing mounted media and writing the selected output to `./output`.

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output \
  --dry-run
```

### Auto-import A Mounted Disc And Continue

```bash
pnpm run extract:auto-import:dry-run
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
pnpm run extract -- \
  --src input/IMAGE \
  --dst /tmp/dicom-core-check \
  --dry-run
```

### Write The Selected Series To A New Directory

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output
```

### Allow Writing Into An Existing Destination Directory

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output \
  --overwrite
```

### Import A Mounted Disc And Write The Selected Output

```bash
pnpm run extract:auto-import
```

### Import A Mounted Disc And Immediately Build A Candidate `.drc`

```bash
pnpm run extract:auto-import:drc
```

## CLI Arguments

- `--src`
  - Source directory, typically a hospital-exported DICOM folder
  - Not required when `--auto-import` is used
- `--auto-import`
  - Scans mounted volumes under `/Volumes/*` for supported DICOM media layouts, currently `DICOMDIR + IMAGE/` and `DICOMDIR + PAT*/STD*/SER*`, preferring `SMARTPUB`
  - Copies only `DICOMDIR` plus the detected DICOM data directories into `input/imports/<volume>-<timestamp>/`
  - Reuses an existing import when the mounted media fingerprint matches, avoiding duplicate copies
  - Shows import and scan progress in the CLI, and writes the run log to `input/imports/logs/auto-import-<timestamp>.log.ndjson`
- `--dst`
  - Destination root where the tool writes `patients/<patient>/<study>/...`
- `--max-slice-thickness-mm`
  - Default: `1.25`
  - Keeps only thin-slice CT series at or below this thickness
- `--exclude-keywords`
  - Overrides the default exclusion keywords
- `--primary-kernels`
  - Overrides the default kernel priority order
- `--dry-run`
  - Analyzes only and does not copy the selected output series
  - If `--auto-import` is explicitly enabled, the import step still runs or reuses an existing import
- `--overwrite`
  - Allows writing into an existing destination directory

## Candidate DRC Commands

If you already have retained series under `output/`, you can build an experimental VitaWorks candidate `.drc` directly:

```bash
pnpm run drc:from-output
```

If you want the whole pipeline in one command, run:

```bash
pnpm run extract:auto-import:drc
```

Notes:

- This script passes `--overwrite` by default so it can be repeated without manually clearing `output/`
- Retained CT series are written under `./output/patients/<patient>/<study>/dicom/`
- Candidate `.drc` files are written under `output/patients/<patient>/<study>/artifacts/drc_candidates/`

## Default Selection Logic

Default rules:

1. Keep only `CT`
2. Exclude `topogram`, `scout`, `localizer`, `dose report`, and `protocol`
3. Keep only thin-slice series with `SliceThickness <= 1.25 mm`
4. Prefer the kernel that is better suited as the main reconstruction input among retained thin-slice series
5. Keep the remaining thin-slice CT series as well, but label them as `auxiliary`

For details, see [docs/CORE_SELECTION_LOGIC.md](./docs/CORE_SELECTION_LOGIC.md).

## Output

Each dataset directory will contain:

- `dicom/`
- `reports/`
- `artifacts/`

In practice:

- retained series go under `output/patients/<patient>/<study>/dicom/<role>/<series-dir>/`
- reports go under `output/patients/<patient>/<study>/reports/`
- generated `.drc` candidates go under `output/patients/<patient>/<study>/artifacts/drc_candidates/`
- `series_summary.json` also records top-level patient and study fields such as `patientName`, `patientId`, `patientBirthDate`, `studyDate`, `studyTime`, and `studyDescription`

Retained series directory naming pattern:

```text
patients/<patient>/<study>/dicom/<role>/S<series-number>_<modality>_<slice-thickness>mm_<kernel>/
```

For example:

```text
patients/ZHONG_YUE_YING_PID_123477-2_DOB_19630210/20250910_145906_WHOLE_BODY/dicom/primary/S3_CT_2.500000mm_STANDARD/
patients/ZHONG_YUE_YING_PID_123477-2_DOB_19630210/20250910_145906_WHOLE_BODY/reports/series_summary.json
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
- Auto-import, mounted-media detection, and duplicate import reuse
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
