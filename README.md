# VekMD

[![Release](https://img.shields.io/github/v/release/ValkyrieIII/VekMD?label=release)](https://github.com/ValkyrieIII/VekMD/releases/latest)
[![CI](https://github.com/ValkyrieIII/VekMD/actions/workflows/ci.yml/badge.svg)](https://github.com/ValkyrieIII/VekMD/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/platform-Windows%20x64-0078D6?logo=windows&logoColor=white)

面向 Windows 的轻量 Markdown 阅读与编辑器，基于 **Tauri v2 + Rust + Svelte 5**。界面与交互参考了Google Antigravity，按个人审美习惯设计，偏向克制、紧凑，启动快、占用低。

[Logo 设计手记 · 线与线之间](docs/logo.md)

![VekMD 深色主题预览](docs/screenshot-dark.png)

<details>
<summary>浅色主题预览</summary>

![VekMD 浅色主题预览](docs/screenshot-light.png)

</details>

## 下载与安装

前往 [Releases](https://github.com/ValkyrieIII/VekMD/releases/latest) 下载 `VekMD_*_x64-setup.exe` 安装（Windows 10/11 x64，依赖系统自带的 WebView2）。

- 安装包未购商业代码签名，如遇 SmartScreen 提示「Windows 已保护你的电脑」，点 **更多信息 → 仍要运行** 即可。
- 从 `v0.2.0` 起支持应用内自动更新：启动后后台静默检查并预下载，完成后右上角会出现 `Restart to Update →`，也可在菜单里手动点「检查更新」。

## 特性

- **阅读与编辑**：支持常见 Markdown 语法、表格、任务列表、Alerts、KaTeX 公式、Mermaid 图表、代码块复制、章节折叠和图片/图表灯箱；切到 `Edit` 模式时才加载 CodeMirror 6 编辑器。
- **文件浏览**：左侧文件夹树懒加载、面包屑同级切换、快速打开（`Ctrl+P`）、页内搜索和跨文件搜索，重启恢复上次标签页。
- **界面习惯**：无边框一体化顶栏、暗色/浅色主题、字号缩放、单实例复用窗口，默认关联 `.md` 等常见后缀。
- **低打扰**：本地文件变更自动刷新，缓存最近打开的文件，支持应用内自动更新。

## 常用快捷键

| 快捷键 | 功能 |
| :--- | :--- |
| `Ctrl+O` / `Ctrl+K` | 打开文件 / 打开文件夹 |
| `Ctrl+E` | 切换阅读（Preview）与编辑（Edit）模式 |
| `Ctrl+S` | 保存当前编辑内容 |
| `Ctrl+W` / 中键点标签 | 关闭当前标签页 |
| `Ctrl+P` | 快速打开文件 |
| `Ctrl+F` / `Ctrl+Shift+F` | 页内搜索 / 跨文件全文搜索 |
| `Ctrl+B` / `Ctrl+Shift+O` | 切换左侧文件树 / 右侧本页大纲 |
| `Ctrl+T` | 切换明暗主题 |
| `Ctrl+滚轮` / `Ctrl+=/−/0` | 缩放 / 重置字号 |

## 本地开发与构建

环境要求：Node.js 20+、`pnpm`、Rust (`stable-x86_64-pc-windows-msvc`)、VS 2022 Build Tools（C++）。

```powershell
pnpm install
pnpm test
pnpm build
pnpm tauri dev
```

打包 Windows Release 可执行文件：

```powershell
pnpm tauri build --no-bundle
```

产出位置：`src-tauri/target/release/vekmd.exe`。

## CI / CD 与发布

- **CI**（`.github/workflows/ci.yml`）：`push` 到 `main` 或发起 PR 时自动跑前端测试、构建与 Windows Rust 测试。
- **Release**（`.github/workflows/release.yml`）：发版前同步更新 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 版本号，推送 `v*` 标签（如 `git tag v0.2.0 && git push origin v0.2.0`）后，自动构建 NSIS 安装包并结合 `TAURI_SIGNING_PRIVATE_KEY` Secret 生成 `.sig` 和 `latest.json` 发布到 GitHub Releases。
