# VekMD

轻量、低资源、响应快的 Windows Markdown 阅读与编辑器，基于 **Tauri v2 + Rust + Svelte 5** 构建。

## 特性

- **极简现代界面**：无边框一体化 36px 顶栏（Logo 菜单 + 标签页 + Win11 窗口控制）、冷静蓝灰暗色/浅色主题、`0–5px` 锐利圆角。
- **专注阅读**：左对齐 `100%` 铺满阅读区、12 篇 LRU 源码与渲染缓存（切标签秒出）、`notify` 防抖热重载、CJK 括号/标点加粗修复。
- **丰富 Markdown 支持**：GFM 表格/任务列表、5 类 GitHub Alerts、KaTeX 公式、Mermaid 图表（支持点击进矢量灯箱）、图片灯箱、代码块一键复制、章节折叠。
- **按需懒加载编辑（CodeMirror 6）**：按 `Ctrl+E` 或切到 `Edit` 模式才加载（纯阅读 0 KB 开销），支持行号、语法高亮、括号匹配/自动闭合、`Tab` 缩进与 `Ctrl+S` 直接保存。
- **高效导航**：VS Code 风格单层懒加载文件树（`↑`/`..` 返回上级、双击进子目录、实时过滤）、面包屑同级下拉列表、`Ctrl+P` 快速打开、`Ctrl+F` 页内搜索、`Ctrl+Shift+F` 跨文件按需搜索、`Ctrl+滚轮` 字号缩放、重启自动恢复会话。
- **Windows 体验**：单实例模式（双击新 `.md` 复用已有窗口）、`.md`/`.markdown`/`.mdown`/`.mkd` 文件关联、排除旧 `DECORATIONS` 状态的窗口记忆。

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

- **CI**（`.github/workflows/ci.yml`）：每次 push 到 `main` 或发起 PR 时自动运行前端类型检查、单元测试、前端构建与 Windows Rust 编译检查。
- **Release**（`.github/workflows/release.yml`）：推送 `v*` 标签（例如 `git tag v0.1.0 && git push origin v0.1.0`）时，自动在 `windows-latest` 构建 NSIS 安装包并发布到 GitHub Releases。
