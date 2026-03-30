#!/usr/bin/env python3
"""Extract reconstruction-ready thin-slice CT series from a DICOM export."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import struct
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable


LONG_VR = {"OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UR", "UT", "UN"}
TARGET_TAGS = {
    (0x0008, 0x0060): "Modality",
    (0x0008, 0x1030): "StudyDescription",
    (0x0008, 0x103E): "SeriesDescription",
    (0x0018, 0x0050): "SliceThickness",
    (0x0018, 0x1210): "ConvolutionKernel",
    (0x0020, 0x000E): "SeriesInstanceUID",
    (0x0020, 0x0011): "SeriesNumber",
    (0x0020, 0x0013): "InstanceNumber",
    (0x0020, 0x0032): "ImagePositionPatient",
    (0x0028, 0x0010): "Rows",
    (0x0028, 0x0011): "Columns",
}
DEFAULT_EXCLUDE_KEYWORDS = ["topogram", "scout", "localizer", "dose report", "protocol"]
DEFAULT_PRIMARY_KERNELS = ["B30F", "B31F", "B32F", "STANDARD", "SOFT"]


@dataclass
class DicomRecord:
    path: Path
    modality: str = ""
    study_description: str = ""
    series_description: str = ""
    slice_thickness: str = ""
    convolution_kernel: str = ""
    series_instance_uid: str = ""
    series_number: str = ""
    instance_number: str = ""
    image_position_patient: str = ""
    rows: int | None = None
    columns: int | None = None


@dataclass
class SeriesSummary:
    key: str
    modality: str = ""
    study_description: str = ""
    series_description: str = ""
    slice_thickness: str = ""
    convolution_kernel: str = ""
    series_instance_uid: str = ""
    series_number: str = ""
    rows: int | None = None
    columns: int | None = None
    files: list[Path] = field(default_factory=list)
    z_positions: list[float] = field(default_factory=list)
    role: str = ""
    exclusion_reason: str = ""

    @property
    def count(self) -> int:
        return len(self.files)

    @property
    def slice_thickness_float(self) -> float | None:
        return parse_float(self.slice_thickness)

    @property
    def kernel_upper(self) -> str:
        return (self.convolution_kernel or "").upper()

    @property
    def z_range(self) -> list[float] | None:
        if not self.z_positions:
            return None
        return [min(self.z_positions), max(self.z_positions)]

    @property
    def file_range(self) -> list[str] | None:
        if not self.files:
            return None
        names = sorted(path.name for path in self.files)
        return [names[0], names[-1]]

    def folder_name(self) -> str:
        thickness = self.slice_thickness if self.slice_thickness else "unknown"
        kernel = sanitize_name(self.convolution_kernel or "unknown")
        role = self.role or "retained"
        series_number_suffix = f"_S{self.series_number}" if self.role != "primary" and self.series_number else ""
        return f"CT_{thickness}mm_{kernel}_{role}{series_number_suffix}"

    def to_dict(self) -> dict:
        return {
            "series_number": self.series_number,
            "series_instance_uid": self.series_instance_uid,
            "modality": self.modality,
            "study_description": self.study_description,
            "series_description": self.series_description,
            "slice_thickness": self.slice_thickness,
            "convolution_kernel": self.convolution_kernel,
            "rows": self.rows,
            "columns": self.columns,
            "count": self.count,
            "file_range": self.file_range,
            "z_range": self.z_range,
            "role": self.role,
            "exclusion_reason": self.exclusion_reason,
        }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Scan a DICOM export, retain thin-slice CT series, and copy them into a clean destination."
    )
    parser.add_argument("--src", required=True, help="Source directory that contains DICOM files.")
    parser.add_argument("--dst", required=True, help="Destination directory for the extracted core dataset.")
    parser.add_argument(
        "--max-slice-thickness-mm",
        type=float,
        default=1.25,
        help="Maximum slice thickness retained as thin-slice CT. Default: 1.25",
    )
    parser.add_argument(
        "--exclude-keywords",
        nargs="*",
        default=DEFAULT_EXCLUDE_KEYWORDS,
        help="Case-insensitive series description keywords to exclude.",
    )
    parser.add_argument(
        "--primary-kernels",
        nargs="*",
        default=DEFAULT_PRIMARY_KERNELS,
        help="Kernel preference order for choosing the primary retained series.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Analyze and report only. Do not copy files.",
    )
    parser.add_argument(
        "--overwrite",
        action="store_true",
        help="Allow writing into an existing destination directory.",
    )
    return parser.parse_args()


def parse_float(value: str | None) -> float | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    try:
        return float(text.split("\\")[0])
    except ValueError:
        return None


def sanitize_name(value: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", value.strip())
    return cleaned.strip("_") or "unknown"


def decode_value(vr: str, raw: bytes) -> str | int | float:
    payload = raw.rstrip(b" \0")
    if not payload:
        return ""
    if vr == "US" and len(payload) >= 2:
        return struct.unpack("<H", payload[:2])[0]
    if vr == "SS" and len(payload) >= 2:
        return struct.unpack("<h", payload[:2])[0]
    if vr == "UL" and len(payload) >= 4:
        return struct.unpack("<I", payload[:4])[0]
    if vr == "SL" and len(payload) >= 4:
        return struct.unpack("<i", payload[:4])[0]
    if vr == "FL" and len(payload) >= 4:
        return struct.unpack("<f", payload[:4])[0]
    if vr == "FD" and len(payload) >= 8:
        return struct.unpack("<d", payload[:8])[0]
    return payload.decode("utf-8", errors="ignore").strip()


def read_record(path: Path) -> DicomRecord | None:
    data = path.read_bytes()
    if len(data) < 132 or data[128:132] != b"DICM":
        return None

    record = DicomRecord(path=path)
    index = 132
    transfer_syntax = "1.2.840.10008.1.2.1"

    while index + 8 <= len(data):
        group, element = struct.unpack("<HH", data[index:index + 4])
        if group != 0x0002:
            break
        vr = data[index + 4:index + 6].decode("ascii", errors="ignore")
        if vr in LONG_VR:
            length = struct.unpack("<I", data[index + 8:index + 12])[0]
            value = data[index + 12:index + 12 + length]
            index += 12 + length
        else:
            length = struct.unpack("<H", data[index + 6:index + 8])[0]
            value = data[index + 8:index + 8 + length]
            index += 8 + length
        if (group, element) == (0x0002, 0x0010):
            transfer_syntax = value.rstrip(b"\0").decode("ascii", errors="ignore")

    explicit = transfer_syntax != "1.2.840.10008.1.2"
    endian = ">" if transfer_syntax == "1.2.840.10008.1.2.2" else "<"

    while index + 8 <= len(data):
        group, element = struct.unpack(endian + "HH", data[index:index + 4])
        tag = (group, element)

        if explicit:
            vr = data[index + 4:index + 6].decode("ascii", errors="ignore")
            if vr in LONG_VR:
                length = struct.unpack(endian + "I", data[index + 8:index + 12])[0]
                start = index + 12
                index = start + length
            else:
                length = struct.unpack(endian + "H", data[index + 6:index + 8])[0]
                start = index + 8
                index = start + length
        else:
            vr = ""
            length = struct.unpack(endian + "I", data[index + 4:index + 8])[0]
            start = index + 8
            index = start + length

        if tag == (0x7FE0, 0x0010):
            break

        if tag not in TARGET_TAGS:
            continue

        field_name = TARGET_TAGS[tag]
        decoded = decode_value(vr, data[start:start + length])
        setattr(record, snake_case(field_name), decoded)

    return record


def snake_case(name: str) -> str:
    chars = []
    for char in name:
        if char.isupper() and chars:
            chars.append("_")
        chars.append(char.lower())
    return "".join(chars)


def scan_dicom_files(src: Path) -> list[Path]:
    return sorted(path for path in src.rglob("*") if path.is_file())


def build_series(records: Iterable[DicomRecord]) -> list[SeriesSummary]:
    series_map: dict[str, SeriesSummary] = {}
    for record in records:
        if record is None:
            continue
        key = record.series_instance_uid or "|".join(
            [record.modality or "", record.series_number or "", record.series_description or ""]
        )
        if key not in series_map:
            series_map[key] = SeriesSummary(
                key=key,
                modality=str(record.modality or ""),
                study_description=str(record.study_description or ""),
                series_description=str(record.series_description or ""),
                slice_thickness=str(record.slice_thickness or ""),
                convolution_kernel=str(record.convolution_kernel or ""),
                series_instance_uid=str(record.series_instance_uid or ""),
                series_number=str(record.series_number or ""),
                rows=int(record.rows) if isinstance(record.rows, int) else None,
                columns=int(record.columns) if isinstance(record.columns, int) else None,
            )
        series = series_map[key]
        series.files.append(record.path)
        z_pos = parse_z(record.image_position_patient)
        if z_pos is not None:
            series.z_positions.append(z_pos)
    return sorted(series_map.values(), key=lambda item: safe_int(item.series_number))


def parse_z(value: str | int | float | None) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if "\\" not in value:
        return None
    try:
        return float(value.split("\\")[-1])
    except ValueError:
        return None


def safe_int(value: str | None) -> int:
    try:
        return int(str(value))
    except (TypeError, ValueError):
        return 10**9


def classify_series(
    summaries: list[SeriesSummary],
    max_slice_thickness_mm: float,
    exclude_keywords: list[str],
    primary_kernels: list[str],
) -> tuple[list[SeriesSummary], list[SeriesSummary]]:
    retained: list[SeriesSummary] = []
    excluded: list[SeriesSummary] = []

    for series in summaries:
        desc = (series.series_description or "").lower()
        if series.modality.upper() != "CT":
            series.exclusion_reason = f"modality={series.modality or 'unknown'}"
            excluded.append(series)
            continue
        if any(keyword.lower() in desc for keyword in exclude_keywords):
            series.exclusion_reason = "description keyword excluded"
            excluded.append(series)
            continue
        thickness = series.slice_thickness_float
        if thickness is None:
            series.exclusion_reason = "missing slice thickness"
            excluded.append(series)
            continue
        if thickness > max_slice_thickness_mm:
            series.exclusion_reason = f"slice thickness {thickness:g} mm > {max_slice_thickness_mm:g} mm"
            excluded.append(series)
            continue
        retained.append(series)

    if not retained:
        return retained, excluded

    kernel_rank_map = {kernel.upper(): index for index, kernel in enumerate(primary_kernels)}

    def primary_sort_key(series: SeriesSummary) -> tuple:
        kernel_rank = kernel_rank_map.get(series.kernel_upper, len(kernel_rank_map) + 100)
        thickness = series.slice_thickness_float if series.slice_thickness_float is not None else 999.0
        return (thickness, kernel_rank, -series.count, safe_int(series.series_number))

    retained.sort(key=primary_sort_key)
    retained[0].role = "primary"
    for series in retained[1:]:
        series.role = "auxiliary"
    return retained, excluded


def write_report(dst: Path, retained: list[SeriesSummary], excluded: list[SeriesSummary], src: Path, args: argparse.Namespace) -> None:
    report_lines = [
        "# Selection Report",
        "",
        f"- Source: `{src}`",
        f"- Max thin-slice threshold: `{args.max_slice_thickness_mm} mm`",
        f"- Dry run: `{args.dry_run}`",
        "",
        "## Retained Series",
        "",
    ]

    if retained:
        for series in retained:
            report_lines.extend(
                [
                    f"### {series.folder_name()}",
                    "",
                    f"- Role: `{series.role}`",
                    f"- SeriesNumber: `{series.series_number}`",
                    f"- Modality: `{series.modality}`",
                    f"- SeriesDescription: `{series.series_description}`",
                    f"- SliceThickness: `{series.slice_thickness}`",
                    f"- Kernel: `{series.convolution_kernel}`",
                    f"- Count: `{series.count}`",
                    f"- File range: `{format_file_range(series.file_range)}`",
                    "",
                ]
            )
    else:
        report_lines.extend(["No retained series.", ""])

    report_lines.extend(["## Excluded Series", ""])
    if excluded:
        for series in excluded:
            report_lines.extend(
                [
                    f"- Series `{series.series_number or '?'} | {series.modality or '?'} | {series.series_description or 'n/a'}`",
                    f"  reason: `{series.exclusion_reason}`",
                ]
            )
    else:
        report_lines.append("No excluded series.")
    report_lines.append("")

    (dst / "SELECTION_REPORT.md").write_text("\n".join(report_lines), encoding="utf-8")

    payload = {
        "source": str(src),
        "max_slice_thickness_mm": args.max_slice_thickness_mm,
        "retained": [series.to_dict() for series in retained],
        "excluded": [series.to_dict() for series in excluded],
    }
    (dst / "series_summary.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def format_file_range(file_range: list[str] | None) -> str:
    if not file_range:
        return "n/a"
    return f"{file_range[0]} -> {file_range[1]}"


def copy_retained_series(dst: Path, retained: list[SeriesSummary]) -> None:
    for series in retained:
        target_dir = dst / series.folder_name()
        target_dir.mkdir(parents=True, exist_ok=True)
        for path in series.files:
            shutil.copy2(path, target_dir / path.name)


def ensure_destination(dst: Path, overwrite: bool, dry_run: bool) -> None:
    if dry_run:
        return
    if dst.exists():
        if not overwrite and any(dst.iterdir()):
            raise SystemExit(f"Destination already exists and is not empty: {dst}")
    else:
        dst.mkdir(parents=True, exist_ok=True)


def main() -> None:
    args = parse_args()
    src = Path(args.src).expanduser().resolve()
    dst = Path(args.dst).expanduser().resolve()

    if not src.exists():
        raise SystemExit(f"Source directory does not exist: {src}")

    ensure_destination(dst, overwrite=args.overwrite, dry_run=args.dry_run)

    records: list[DicomRecord] = []
    for path in scan_dicom_files(src):
        record = read_record(path)
        if record is not None:
            records.append(record)

    if not records:
        raise SystemExit("No DICOM Part 10 files found.")

    summaries = build_series(records)
    retained, excluded = classify_series(
        summaries=summaries,
        max_slice_thickness_mm=args.max_slice_thickness_mm,
        exclude_keywords=args.exclude_keywords,
        primary_kernels=args.primary_kernels,
    )

    if not args.dry_run:
        copy_retained_series(dst, retained)
        write_report(dst, retained, excluded, src, args)

    print(f"Scanned DICOM files: {len(records)}")
    print(f"Retained series: {len(retained)}")
    for series in retained:
        print(
            f"  - {series.role}: series {series.series_number} | {series.series_description} | "
            f"{series.slice_thickness} mm | {series.convolution_kernel} | {series.count} files"
        )
    print(f"Excluded series: {len(excluded)}")
    for series in excluded:
        print(
            f"  - excluded: series {series.series_number or '?'} | {series.modality or '?'} | "
            f"{series.series_description or 'n/a'} | {series.exclusion_reason}"
        )


if __name__ == "__main__":
    main()
