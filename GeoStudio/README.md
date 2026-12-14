# GeoStudio

这个目录是从 GeoTexture System 独立维护的 GeoStudio 工作副本。

完整工作快照由维护者从 GitHub Releases 单独提供，包括制图样本、Blender 和 QGIS 工程及研究资料。[GeoStudio Releases](https://github.com/wery-oo/Geo-texture-system/releases)

在 `GeoStudio/geo-texture-app/` 运行 `npm ci` 和 `npm run dev`，打开 [本机 GeoStudio](http://127.0.0.1:3012/)。本机开发模式使用 OpenFreeMap 底图和 Mapzen 高程。macOS 或 Linux 可运行 `GeoStudio/启动 GeoStudio.command`，Windows 可双击 `GeoStudio/启动 GeoStudio.cmd`。

生产构建使用本机配置的 `NEXT_PUBLIC_MAPBOX_TOKEN`。使用 Blender 出图时配置 `BLENDER_PATH`。

自动化检查在同一目录执行 `npm test`，覆盖 DEM 画笔、区界裁切和 SHP 导入。

泰山、九龙东和珠江口示例优先读取本机 `public/atlas-*` 缓存。新检出仓库时，高程从 Mapzen、矢量从 OpenFreeMap、卫星影像从 Esri 获取。泰山实景示例在影像不可用时显示随应用提供的 ASTER 高程。内置行政区划和运行时岩性库随应用提供。

本机环境文件、依赖、运行日志与临时质检文件不在快照内。
