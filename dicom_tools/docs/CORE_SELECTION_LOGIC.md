# Core DICOM Selection Logic

This document captures the logic used to extract the reconstruction-ready CT data from a mixed hospital CD export.

## Goal

The goal is to reduce a noisy CD export into a smaller dataset that is more useful for:

- lung 3D reconstruction
- nodule review in thin-slice CT
- follow-up import into tools such as 3D Slicer

This logic is optimized for CT discs that contain:

- a standard DICOM dataset
- Windows-only viewers
- scout or topogram images
- thick-slice review series
- thin-slice reconstruction series
- SR dose reports or protocol pages

## What The Script Reads

The script only uses standard DICOM metadata. It does not depend on the bundled Windows software.

Main fields used:

- `Modality`
- `StudyDescription`
- `SeriesDescription`
- `SeriesInstanceUID`
- `SeriesNumber`
- `SliceThickness`
- `ConvolutionKernel`
- `ImagePositionPatient`
- `Rows`
- `Columns`

## Selection Rules

### Rule 1: keep only CT image series

The script excludes non-CT modalities such as:

- `SR`
- `PR`
- `KO`

Reason:

These files may be clinically relevant, but they are not input data for lung volume reconstruction.

### Rule 2: exclude obvious non-reconstruction series by description

Series are excluded if the description contains any of these keywords:

- `topogram`
- `scout`
- `localizer`
- `dose report`
- `protocol`

Reason:

These series are used for planning, documentation, or radiation reporting, not for lung reconstruction.

### Rule 3: keep thin-slice CT only

Default rule:

- keep CT series with `SliceThickness <= 1.25 mm`

Reason:

Thin slices are usually the right input for 3D reconstruction and small nodule review.

Thicker series such as `5.0 mm` are useful for quick review, but they lose too much spatial detail for precise 3D work.

### Rule 4: rank the retained thin-slice CT series

Among the retained thin-slice CT series:

- the preferred primary series is the one whose kernel best matches a soft-to-standard reconstruction
- by default, kernel preference is:
  - `B30f`
  - `B31f`
  - `B32f`
  - `STANDARD`
  - `SOFT`

If multiple candidates remain, the script breaks ties by:

1. thinner slice thickness first
2. preferred kernel rank first
3. larger image count first

Reason:

For lung and thoracic reconstruction workflows, a softer thin-slice series is often the most stable base volume for segmentation and 3D reconstruction.

### Rule 5: keep other thin-slice CT as auxiliary series

Other thin-slice CT series that pass the filter are still copied, but labeled as auxiliary.

Reason:

Sharpened kernels such as `B70f` can be useful for edge review, lung parenchyma inspection, and nodule boundary confirmation, even if they are not the best primary reconstruction input.

## Output Convention

The script creates one folder per retained series.

Folder naming pattern:

```text
CT_<slice-thickness>mm_<kernel>_<role>[_S<series-number>]
```

Examples:

```text
CT_1.0mm_B30f_primary
CT_1.0mm_B70f_auxiliary_S4
```

It also writes:

- `SELECTION_REPORT.md`
- `series_summary.json`

to the destination directory.

## Known Limits

This is a rule-based filter, not a medical classifier.

Cases that may still need manual review:

- multiple thin-slice CT phases with contrast timing differences
- PET/CT or multi-modality studies
- unusual kernel naming conventions
- studies where the clinically relevant series is not the softest thin series

For example, if a disc contains several thin-slice chest CT series from different phases, the script will still keep them, but the user should verify which one is the intended primary volume.

## Reuse Guidance

This logic is a good fit when:

- the source is a hospital CD or exported folder
- the target is reconstruction or visual review
- you want a smaller clean dataset for macOS or cross-platform tools

It is not intended to replace clinical interpretation.
