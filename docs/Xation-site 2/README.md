# Xation 官网预览

直接打开 index.html；或将本目录的 HTML、CSS、JS 和两个 SVG 一起放到静态服务器。没有外部资源，也不依赖打包工具。

手动验收：桌面和窄屏分别检查首屏、组合/拆开图层、切换三个终端示例、展开架构说明、复制快速开始命令。终端仅演示，不执行输入。公开上线前需确认代码仓库或发行包地址，目前快速开始面向已有源码的用户。

品牌短片：首次访问播放，Esc 或 Skip intro 跳过，导航 Play intro 重播。深链接和系统减少动态效果模式不自动播放。演示与视频共用 motion.js，纯本地矢量，无需下载视频。

Mono 短片：index.html?intro=blue（默认长春花蓝）、?intro=ink（夜墨）、?intro=paper（纸白）。每种配色在会话内首次播放，可点击 Play intro 重播。动画与终端预览使用 Maple Mono Normal Medium v7.9，滚动区域使用透明度渐变。落版缩至导航栏实测坐标，交接给原 SVG 字标。部署时包含 maple.css 和 Maple-LICENSE.txt（SIL OFL 1.1）。
