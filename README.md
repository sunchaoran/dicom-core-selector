# DICOM Tools Workspace

这个仓库当前主要承载一个可发布的 Node.js CLI 项目：

- [dicom_tools](./dicom_tools)

它的用途是从医院导出的混合 DICOM 数据中，筛出更适合三维重建和薄层阅片的核心 CT 序列。

## 仓库结构

```text
.
├── dicom_tools/          # Node.js CLI 项目
├── 1/                    # 本地原始光盘内容，已 git ignore
└── 肺部三维重建_核心数据/ # 本地派生数据，已 git ignore
```

说明：

- `1/` 是本地光盘原始内容目录，不属于项目源码的一部分
- `肺部三维重建_核心数据/` 是本地派生数据目录，也不应进入版本控制
- 真正准备上传到 GitHub 的工程内容集中在 `dicom_tools/`

## 推荐仓库定位

如果你后面准备公开这个仓库，一个比较自然的定位是：

- 仓库名：`dicom-core-selector`
- 简介：`Node.js CLI for extracting reconstruction-ready thin-slice CT series from mixed DICOM exports`

## 开发入口

进入项目目录后：

```bash
cd dicom_tools
npm test
node ./bin/dicom-core-selector.js --help
```
