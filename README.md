# dicom-core-selector

一个面向医院 DICOM 导出目录的 Node.js CLI 工具，用来筛出更适合三维重建和薄层阅片的核心 CT 序列。

English README: [README.en.md](./README.en.md)

这个项目来自一次实际的医院光盘整理需求，目标是把混杂在一起的 DICOM 数据、Windows 查看器、定位片、厚层重建和 SR 报告中，提取出真正适合后续导入 [3D Slicer](https://github.com/Slicer/Slicer) 或其他跨平台工具的薄层 CT 数据。

筛选后的输出结果可以直接作为开源项目 [3D Slicer](https://github.com/Slicer/Slicer) 的更干净输入数据使用。

## 特性

- 零第三方运行时依赖
- 直接读取标准 DICOM Part 10 文件
- 只保留薄层 CT，自动排除常见非核心序列
- 可从已挂载的 DICOM 光盘自动导入到 `input/imports/`
- CLI 会显示导入和扫描阶段的进度条，并把运行日志写入 `input/imports/logs/`
- 自动给保留序列标记 `primary` / `auxiliary`
- 输出可读的 `SELECTION_REPORT.md` 和机器可读的 `series_summary.json`
- 提供可测试的 Node 模块和 CLI 入口

## 目录约定

- `input/`
  - 本地原始光盘内容目录，不属于项目源码
  - 使用 `--auto-import` 时，会在 `input/imports/<volume>-<timestamp>/` 下保存导入结果
  - 自动导入的运行日志会写到 `input/imports/logs/auto-import-<timestamp>.log.ndjson`
- `output/`
  - 本地派生数据目录，不属于项目源码
- 这两个目录默认都被 git ignore

## 项目结构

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
├── input/   # 本地原始光盘内容，已 git ignore
│   └── imports/   # 自动导入的挂载光盘副本，已 git ignore
│       └── logs/  # 自动导入运行日志，已 git ignore
├── output/  # 本地派生数据，已 git ignore
├── run.js
├── package.json
├── README.en.md
└── README.md
```

说明：

- `src/index.js`
  - 对外导出的主入口
- `src/cli/`
  - CLI 解析和终端输出
- `src/dicom/`
  - DICOM 元数据读取
- `src/series/`
  - 序列分组和筛选规则
- `src/io/`
  - 文件扫描、复制、报告输出
- `src/utils/`
  - 纯工具函数
- `bin/dicom-core-selector.js`
  - CLI bin 入口
- `run.js`
  - 根目录快捷入口，适合本地直接运行
- `legacy/extract-core-dicom-series.py`
  - 本项目早期 Python 版本，保留作参考

## 安装与运行

### 通过 pnpm script 运行

最省事的默认入口：

```bash
pnpm run extract
```

这等价于自动导入已挂载光盘并把结果输出到 `./output`。

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output \
  --dry-run
```

### 自动导入已挂载光盘并继续处理

```bash
pnpm run extract:auto-import:dry-run
```

### 使用兼容入口

```bash
node ./run.js \
  --src input/IMAGE \
  --dst ./output \
  --dry-run
```

### 作为全局 CLI 使用

在项目目录执行：

```bash
pnpm link --global
```

然后就可以：

```bash
dicom-core-selector --src input/IMAGE --dst ./output --dry-run
```

## 常用命令

### 先分析，不复制文件

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst /tmp/dicom-core-check \
  --dry-run
```

### 正式输出到新目录

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output
```

### 允许写入已有目标目录

```bash
pnpm run extract -- \
  --src input/IMAGE \
  --dst ./output \
  --overwrite
```

### 自动导入挂载光盘后输出结果

```bash
pnpm run extract:auto-import
```

## 命令行参数

- `--src`
  - 源目录，通常是医院导出的 DICOM 文件夹
  - 使用 `--auto-import` 时不需要再提供
- `--auto-import`
  - 扫描 `/Volumes/*` 下受支持的 DICOM 光盘布局，当前支持 `DICOMDIR + IMAGE/` 和 `DICOMDIR + PAT*/STD*/SER*`，优先使用 `SMARTPUB`
  - 只会把 `DICOMDIR` 和检测到的 DICOM 数据目录复制到 `input/imports/<volume>-<timestamp>/`
  - 如果检测到已导入过相同内容，会直接复用已有目录，避免重复复制
  - CLI 会显示导入与扫描进度，并把本次运行过程写入 `input/imports/logs/auto-import-<timestamp>.log.ndjson`
- `--dst`
  - 目标目录，脚本会把保留序列复制到这里
- `--max-slice-thickness-mm`
  - 默认 `1.25`
  - 只保留不大于这个厚度的薄层 CT
- `--exclude-keywords`
  - 覆盖默认排除关键词
- `--primary-kernels`
  - 覆盖默认 kernel 优先级
- `--dry-run`
  - 只分析，不复制筛选后的输出序列
  - 如果显式启用了 `--auto-import`，仍然会先执行导入或复用已有导入结果
- `--overwrite`
  - 允许写入已有目标目录

## 默认筛选逻辑

默认规则：

1. 只保留 `CT`
2. 排除 `topogram`、`scout`、`localizer`、`dose report`、`protocol`
3. 只保留 `SliceThickness <= 1.25 mm` 的薄层序列
4. 在保留的薄层序列里优先选择更适合作为主重建输入的 kernel
5. 其余薄层 CT 仍然保留，但标记为 `auxiliary`

详细说明见 [docs/CORE_SELECTION_LOGIC.md](./docs/CORE_SELECTION_LOGIC.md)

## 输出内容

目标目录会包含：

- 每个保留序列自己的文件夹
- `SELECTION_REPORT.md`
- `series_summary.json`

目录命名模式：

```text
CT_<slice-thickness>mm_<kernel>_<role>[_S<series-number>]
```

例如：

```text
CT_1.0mm_B30f_primary
CT_1.0mm_B70f_auxiliary_S4
```

## 作为库使用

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

## 测试

```bash
pnpm test
```

当前测试覆盖：

- 非 CT 序列的分组行为
- 自动导入、挂载卷识别和重复导入复用
- 薄层 CT 的主辅序列排序
- 输出目录命名
- DICOM 文本字段解析辅助函数

## 适用场景

适合：

- 医院导出的混合 DICOM 目录整理
- 为 [3D Slicer](https://github.com/Slicer/Slicer)、`Weasis`、`Horos` 等工具准备更干净的输入数据
- 从带有查看器和附加报告的光盘目录中提取真正用于重建的薄层 CT

不适合：

- 替代专业阅片和诊断
- 直接做肺结节自动检测或病灶分类
- 处理压缩编码、增强后处理或复杂私有序列的完整医学工作站需求
