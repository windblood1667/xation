<p align="center">
  <img src="mark.svg" alt="Xation" width="40">
</p>

<h1 align="center">Xation Website</h1>

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

---

Open `index.html` directly, or deploy this directory as-is to Cloudflare Pages or any static host. Zero external resources and zero build step required.

## Cloudflare Pages Settings

- **Framework preset**: None
- **Build command**: *(leave empty)*
- **Build output directory**: `site`
- **Root directory**: Repository root

Bind a custom domain or use the assigned `*.pages.dev` URL after deployment. Download buttons and repository links point to `https://github.com/windblood1667/xation` and its `releases/latest`.

## Manual Verification

On both desktop and narrow viewports, verify the hero section, **language switching (`EN` / `中文`, default `en-US`)** and reload persistence, theme switching and reload persistence, entering `/help`, toggling architecture descriptions, switching presets (`Standard` / `Anthropic` / `Full` / `Offline Echo`) and platforms (`macOS Apple Silicon` / `Intel` / `Linux` / `Windows` / `From source`), and copying install commands. The embedded terminal plays built-in examples only.

## Intro Film, Languages & Typography

The brand intro plays on first visit (`Esc` or **Skip intro** to skip; **Play intro** in nav to replay). Deep links and `prefers-reduced-motion` skip autoplay. Both demo and intro share `motion.js`—pure local vector graphics with no video download.

Top-right controls switch language (**EN** default, or **中文**; override via `?lang=zh-CN` / `?lang=en`) and theme (light, dark, or follow system), persisted when storage is available. Override the intro palette with `?intro=blue`, `?intro=ink`, or `?intro=paper`. The intro wordmark and header wordmark share the bundled **Maple Mono Normal Medium v7.9** font—keep `maple.css` and `Maple-LICENSE.txt` (SIL OFL 1.1) when deploying. Chinese body, monospace, and serif accents use local system CJK fallback stacks (`PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei` / `Noto Sans CJK SC` and `Songti SC` / `Noto Serif CJK SC`) with zero external font requests, paired with dedicated `:lang(zh-CN)` line-height and letter-spacing rules.
