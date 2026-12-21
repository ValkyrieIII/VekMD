// 使用构建产物和内存中的 IPC 替身，仅验证前端，原生窗口及磁盘监听需另测。
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

const fixture = [
  '# Task Packet · agmd', '## 1. Objective',
  '将 **Markdown** 文档以 Antigravity 风格展示。阅读区域使用 `100%` 宽度，支持中文和英文。',
  '- [x] 预览与源码切换\n- [ ] [跨文件引用](./notes.md#中文标题)',
  '## 2. Alerts 与代码块',
  ...['NOTE', 'TIP', 'WARNING', 'IMPORTANT', 'CAUTION'].map(type => '> [!' + type + ']\n> 示例 **Markdown** 内容。'),
  '```rust\nfn main() { println!("agmd"); }\n```',
  '## 3. 数学公式和图表', '$E=mc^2$', '```mermaid\ngraph LR\nA[Read] --> B[Preview]\n```',
  '<img src=x onerror="throw 1">', '[危险链接](javascript:alert(1))'
].join('\n\n')

function installMock(text) {
  let id = 0
  const callbacks = new Map()
  const listeners = new Map()
  window.isTauri = true
  window.refreshFixture = () => {
    text += '\n\n## Updated'
    listeners.get('file-changed')({ payload: 'D:/docs/task.md' })
  }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    transformCallback(fn) { callbacks.set(++id, fn); return id },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'plugin:event|listen':
          listeners.set(args.event, callbacks.get(args.handler))
          return args.handler
        case 'get_startup_files': return ['D:/docs/task.md']
        case 'read_markdown_file':
          return args.path.endsWith('task.md') ? text : '# Notes\n\n## 中文标题\n\nHello'
        case 'resolve_local_path': return 'D:/docs/notes.md'
        case 'list_dir_entries':
          return (args.dir === 'D:/docs' ? ['sample', 'task.md', 'notes.md'] : ['child.md'])
            .map(name => ({ name, path: args.dir + '/' + name, isDir: name === 'sample' }))
        default: return null
      }
    }
  }
}

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
let browser
try {
  browser = await chromium.launch({ channel: 'msedge' })
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } })
  const errors = []
  page.on('pageerror', e => { errors.push(e); console.error(e) })
  page.setDefaultTimeout(6000)
  await page.addInitScript(installMock, fixture)
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port)
  await page.waitForSelector('.diagram svg')
  const size = selector => page.locator(selector).boundingBox()
  assert.equal((await size('.topbar')).height, 36)
  assert.equal((await size('.breadcrumb-bar')).height, 32)
  assert.equal((await size('.sidebar')).width, 248)
  assert.equal((await size('.toc')).width, 204)
  assert.equal((await size('article')).x, 288)
  assert.equal(await page.locator('.alert').count(), 5)
  for (const selector of ['.hljs-keyword', '.katex', 'input[type=checkbox]:checked', '.copy-btn']) {
    assert.ok(await page.locator(selector).count(), selector)
  }
  assert.equal(await page.locator('article img, article script, [data-link^="javascript:"]').count(), 0)
  await page.screenshot({ path: 'dist/dark.png' })
  await page.keyboard.press('Control+f')
  await page.keyboard.type('Markdown')
  await page.waitForSelector('.search span:text("1/6")')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('.search span').innerText(), '2/6')
  await page.keyboard.press('Escape')
  await page.getByText('Raw', { exact: true }).click()
  assert.equal(await page.locator('.raw-view').textContent(), fixture)
  await page.getByText('Preview', { exact: true }).click()
  await page.keyboard.press('Control+b')
  await page.waitForSelector('.sidebar', { state: 'hidden' })
  assert.equal((await size('article')).x, 40)
  await page.keyboard.press('Control+b')
  await page.getByText('sample', { exact: true }).click()
  await page.waitForSelector('.tree-row:has-text("child.md")')
  await page.locator('.sidebar-filter input').fill('child')
  assert.equal(await page.locator('.sidebar-footer span').innerText(), '1 file')
  await page.locator('.sidebar-filter input').fill('')
  await page.keyboard.press('Control+t')
  await page.waitForSelector('html:not(.dark)')
  await page.waitForSelector('.diagram svg')
  await page.screenshot({ path: 'dist/light.png' })
  await page.evaluate(() => window.refreshFixture())
  await page.waitForSelector('article #updated')
  await page.getByText('跨文件引用', { exact: true }).click()
  await page.waitForSelector('h2.anchor-flash')
  assert.equal(await page.locator('.toc .active').innerText(), '中文标题')
  assert.equal(await page.locator('.tab').count(), 2)
  await page.locator('.tab.active .tab-x').click()
  await page.waitForSelector('article #updated')
  assert.deepEqual(errors, [])
  console.log('PASS Edge: layout, rendering, search, Raw, sidebar, theme, reload, cross-file anchors and tabs')
} finally {
  await browser?.close()
  server.httpServer.close()
}
