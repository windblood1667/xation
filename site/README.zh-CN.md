<p align="center">
  <img src="mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">Xation 官网</h1>

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

---

直接打开 `index.html`，或将本目录静态资源原样部署到 Cloudflare Pages / 任意静态服务器。没有外部资源，也不依赖打包工具。

## Cloudflare Pages 部署设置

- **Framework preset**：None
- **Build command**：留空
- **Build output directory**：`site`
- **Root directory**：仓库根目录

部署后绑定自定义域名或使用分配的 `*.pages.dev` 地址即可；页面内下载按钮与代码链接指向 `https://github.com/windblood1667/xation` 与其 `releases/latest`。

## 手动验收

桌面和窄屏分别检查首屏、**语言切换（`EN` / `中文`，默认 `en-US`）** 与刷新保持、主题切换与刷新、输入 `/help`、切换架构说明、切换预设（Standard / Anthropic / Full / Offline Echo）与平台（macOS Apple Silicon / Intel / Linux / Windows / From source）并复制命令。终端仅显示内置示例，不执行输入。

## 品牌短片、多语言与字体

品牌短片首次访问播放，`Esc` 或 `Skip intro` 跳过，导航 `Play intro` 重播。深链接和系统减少动态效果模式不自动播放。演示与视频共用 `motion.js`，纯本地矢量，无需下载视频。

右上角可切换语言（默认英文 `EN`，可切 `中文`，也支持 `?lang=zh-CN` / `?lang=en` 直达）与主题（浅色、深色或跟随系统），浏览器允许时会记住偏好。开屏跟随页面，可用 `index.html?intro=blue`、`?intro=ink`、`?intro=paper` 指定配色。开屏动画末尾字标与页面顶部品牌字标共用内嵌的 **Maple Mono Normal Medium v7.9**，部署时须保留 `maple.css` 和 `Maple-LICENSE.txt`（SIL OFL 1.1）。中文正文、等宽演示与衬线强调词走零外链的本地 CJK 回退字体栈（`PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei` / `Noto Sans CJK SC` 与 `Songti SC` / `Noto Serif CJK SC`），并单独配置 `:lang(zh-CN)` 的字距与行高。
