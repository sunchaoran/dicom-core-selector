# DRC Reverse Engineering Notes

这个文档记录当前对 `VitaWorks` 观察样本 `.drc` 的逆向结论。它不是官方格式说明，只基于样本二进制分析。

## 当前结论

观察样本里，`.drc` 不是单一图像文件，而是一个容器：

1. 固定头部 `0x1024` 字节，开头是 `IPFFS`
2. 一串顺序内容块
3. 每两个内容块之间都有一个 16 字节分隔符
4. 末尾是一个 footer 索引表

样本中的内容块顺序是：

1. 顶层 `project.xml`
2. `segmentation/.../project.xml`
3. `23` 个 `mesh.ply`
4. `145` 个 `DICOM Part 10` 文件
5. `DICOM/DICOM.xml`
6. footer

## 分隔符

每个内容块后面都有：

- `8` 字节 `0xff`
- `8` 字节小端整数，表示“下一个内容块的长度”

也就是：

```text
[payload]
[ff ff ff ff ff ff ff ff]
[next_chunk_size_le_u64]
```

注意：

- XML 块本身带行尾
- 前两个 `project.xml` 在样本里是 `CRLF`
- `DICOM.xml` 在样本里是 `LF`

## footer 文件表

样本的 footer 是索引表，里面既有 UTF-16BE 的名称表，也有一张可更新的文件记录表。

### 名称表

当前样本里，名称表条目可以稳定解析成：

```text
[BE16 id]
[BE16 flags]
[BE16 name_byte_length]
[UTF-16BE name]
[00 00 00 00 00 00]
```

已经确认的性质：

- 名称表是单独的一段，能解析出 `198` 个名称条目
- 名称字符串是 `UTF-16BE`
- 条目之间除了标准 6 字节零尾，还有少量 `0/4/8` 字节间隙
- 这些间隙看起来和目录分组或内部索引有关，但还没完全解出来
- DICOM 文件名在名称表中的顺序不是切片顺序，也不是字典序
- 这意味着名称表很可能服务于某种内部索引，而不只是“路径列表”

当前样本里，名称表对应的逻辑树是：

- `DICOM`
- `DICOM/<series_uid>`
- `145` 个 `.dcm`
- `DICOM.xml`
- `segmentation`
- `segmentation/<series_uid>`
- `23` 个分割目录，每个目录下一个 `mesh.ply`
- `segmentation/.../project.xml`
- `project.xml`

当前已经确认记录表的单条记录是：

```text
[BE32 id]
[BE32 0]
[BE64 logical_offset]
[BE64 size]
[BE64 0]
[BE32 0]
```

其中：

- `logical_offset` 不是绝对文件偏移
- 样本里它等于 `payload_start - 0x1010`
- 也就是统一减去 `4112` 字节
- 这和 `0x1000` 级别头部再加 16 字节链式前导完全对上

样本里可以验证：

- 顶层 `project.xml` 记录为 `offset=20 size=3202`
- `segmentation/.../project.xml` 记录为 `offset=3238 size=27732`
- 第一份 `mesh.ply` 记录为 `offset=30986 size=16064`
- `DICOM/DICOM.xml` 记录为 `id=171 offset=16689383 size=71138`

### 记录表排序

当前样本里，`171` 条记录的 `id` 和内容顺序关系已经确认：

- `id=1` 是顶层 `project.xml`
- `id=2` 是 `segmentation/.../project.xml`
- `id=3..25` 是 `23` 个 `mesh.ply`
- `id=26..170` 是 `145` 个 DICOM 文件
- `id=171` 是 `DICOM/DICOM.xml`

记录表本身在 footer 里是按 `171 -> 1` 倒序存储的。

## 当前工具能做什么

仓库里的实验工具：

- `node ./bin/observed-drc.js unpack --src <file.drc> --dst <dir>`
- `node ./bin/observed-drc.js pack --src <dir> --out <file.drc>`
- `node ./bin/observed-drc.js inspect --src <file.drc> [--out <report.json>]`
- `node ./bin/observed-drc.js replace-dicom --template <unpacked-template-dir> --dicom-src <dir> --dst <dir> [--selection-mode exact|truncate] [--start <n>] [--project-name <name>] [--out <file.drc>]`
- `node ./bin/observed-drc.js replace-template-pixels --template <unpacked-template-dir> --dicom-src <dir> --dst <dir> [--selection-mode exact|truncate] [--start <n>] [--refresh-dates] [--out <file.drc>]`

能力边界：

- 可以把观察到的样本格式拆开
- 可以从拆开的目录重新打包
- 可以在打包时更新 footer 里的文件偏移和文件大小
- 可以导出 footer 名称表、记录表和未解码尾部的结构化报告
- 已经能对当前样本做字节级 round-trip
- 可以基于现有模板，把一段新的 DICOM 序列灌进模板并生成候选 `.drc`

## 当前实验性生成路径

当前仓库里已经有一个“模板替换 DICOM”的实验命令。它的目标不是“完整生成有效 VitaWorks 项目”，而是快速制造一个候选文件，拿给 `VitaWorks` 实测报错和容忍度。

工作方式：

1. 以一个已经拆开的观察样本作为模板
2. 保持 footer 名称表、记录数、分割目录和 mesh 不变
3. 用新的 DICOM 文件覆盖模板中的 `145` 个 DICOM 槽位
4. 重新生成 `DICOM/DICOM.xml`
5. 可选重新打包成 `.drc`

当前实现的约束：

- 只支持“模板已有多少张 DICOM，就替换多少张”
- `--selection-mode exact` 要求源目录里的 DICOM 数量和模板完全一致
- `--selection-mode truncate` 允许源目录更多，但只截取一个连续窗口
- `--start <n>` 只在 `truncate` 模式下生效，用于决定从第几张开始截取
- 生成结果会保留模板里的 segmentation 和 mesh，因此它们和新 CT 几乎一定不匹配
- `DICOM/DICOM.xml` 会刷新病人/检查描述类元数据，但仍保留模板的容器内部路径和 `Series UID`

另有一条更保守的路径：

1. 保持模板 DICOM 的文件大小、UID、元数据布局和整体 `.drc` 结构不变
2. 只把模板 DICOM 的 `PixelData` 原地替换为新 CT 切片缩放后的像素数据
3. 重新打包，但不改动 `DICOM.xml` 和顶层项目语义

这条路径的目标不是“生成正确元数据的全新项目”，而是验证 VitaWorks 到底容忍多大范围的内容替换。

这条路径现在又多了一层可选实验：

1. 继续保持模板 DICOM slot 字节长度不变
2. 只原地覆盖固定长度的日期/时间字段
3. 覆盖范围包括：
   - 顶层 `project.xml` 的 `date`
   - `DICOM/DICOM.xml` 里的 `Study/Series/Image` 日期时间
   - DICOM 内部 `0008,0020/0021/0023/0030/0031/0033`

注意：

- 这一步仍然只是启发式探针，不代表已经证明 VitaWorks 接受任意 XML/DICOM 元数据改写
- 当前实现故意只碰“可以定长覆盖”的字段，避免把“语义不匹配”和“slot 长度变化”混在一起

## 2026-03-30 Validity Probes

- `validity_probe_pixelflip.drc`
  - 只修改了第一张 DICOM 的一个像素字节
  - 总文件大小不变
  - VitaWorks 可以打开
- `validity_probe_privtag.drc`
  - 只给第一张 DICOM 增加了一个私有 tag，导致该 slot 增长 `32` 字节
  - footer 里的偏移和大小已经由当前工具同步重写
  - VitaWorks 报 `Invaild Project File`
- `validity_probe_resampled_pixels.drc`
  - 保持模板每张 DICOM 的文件大小和整体 `.drc` 体积不变
  - 只把 `PixelData` 原地替换成源 CT 切片缩放后的像素
  - VitaWorks 可以打开
- `template-pixels + refresh-dates`
  - 当前代码已支持在上面这条路径基础上，再原地刷新固定长度日期字段
  - 这一步是为了验证“软件里显示的日期仍然是模板日期”到底只是展示层问题，还是 VitaWorks 在读别的元数据源
  - 结果仍然要以 VitaWorks 实测为准

当前最强结论：

- VitaWorks 并不会拒绝所有二进制修改
- 它至少能接受“slot 大小不变的原地像素替换”
- 当前仓库已经把“slot 大小不变的日期字段原地替换”做成独立探针，便于继续缩小显示层和语义层问题
- 一旦某个模板 DICOM slot 增长或缩短，即使外层 `.drc` footer 偏移和 size 已同步更新，仍然可能被判成 `Invaild Project File`
- 因此当前最可行的生成路径是：
  - `template-locked pixel replacement`
  - 而不是任意 DICOM 替换

这意味着：

- 候选文件可能可以被 `VitaWorks` 打开
- 也可能在读取索引、核对 UID、加载 segmentation 或校验几何时失败
- 不管成功还是失败，错误行为都很有价值，因为它能帮助继续逆向

生成后，工具会在目标目录写一份：

- `_drc/candidate-dicom-replacement.json`

它记录这次用了哪些源 DICOM 文件去覆盖模板槽位，方便后续复现和对照报错。

## 还没完全解出来的部分

下面这些还不能宣称“泛化支持”：

- footer 名称表里 `id` 的完整分配规则
- 名称表里 `0/4/8` 字节间隙的完整语义
- 不同病例/不同 `VitaWorks` 版本是否完全同构
- 文件数量变化时，footer 名称表和记录表总数如何扩展
- 没有 segmentation 的最小可接受 `.drc` 是什么

因此，当前工具更准确的定位是：

- `template-backed packer`
- 对当前观察到的样本结构有效
- 附带结构化 `inspect` 输出，适合作为进一步逆向的基础

## 对“普通 CT 生成 DRC”的现实边界

在当前信息下，能可靠支持的是：

- 保持样本树结构不变
- 保持 footer 记录数不变
- 更新现有内容块并重建 `.drc`

还不能可靠支持的是：

- 从一套任意数量切片的普通 CT，自动生成全新的 footer 名称表
- 自动发明新的 segmentation 节点和项目语义
- 保证生成结果一定能被所有 `VitaWorks` 版本接受

如果要把它推进到“普通 CT -> 全新 `.drc`”，下一步最有价值的是再拿到 2 到 3 个不同病例的 `.drc` 样本，对比：

- footer 的名称表顺序
- `id` 分配规律
- 切片数变化时记录表的排列
- segmentation 数量变化时目录树的变化

## TODO

后面拿到更多 `.drc` 样本后，优先补这几件事：

- 对比不同样本的 footer 名称表，确认 `id` 和 `0/4/8` 字节间隙到底是不是目录层级信号
- 验证不同切片数时，名称表和记录表是否能按线性规则扩展
- 验证不同 segmentation 数量时，顶层 `project.xml`、segmentation `project.xml`、footer 名称表是否同步变化
- 找到没有 segmentation 的最小可接受 `.drc`，判断“纯 DICOM 项目包”是否存在
- 验证 `Series UID`、文件路径、DICOM 内部 `SOP/Series UID` 之间哪些是强校验，哪些只是显示用途
- 验证 `project.xml` 日期、`DICOM.xml` 日期、DICOM 内部日期这三层里，VitaWorks 实际显示优先读哪一层
- 验证“固定长度日期替换”是否仍然能稳定打开，以及显示日期是否已经切换成源 CT 日期
- 记录 `VitaWorks` 对实验候选文件的具体报错文案和触发条件

建议每拿到一个新样本，都先跑：

- `node ./bin/observed-drc.js inspect --src <file.drc> --out <report.json>`

然后把下面这些结果汇总到同一个对比表里：

- `chunk_count`
- `footer.name_entry_count`
- `footer.name_gap_counts`
- `footer.record_count`
- `footer.record_id_range`
- 内容块类型分布
