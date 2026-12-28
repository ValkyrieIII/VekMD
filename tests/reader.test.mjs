import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { preview } from 'vite'

// 构建后设置 VEKMD_UI=1 再运行 pnpm test。IPC 使用内存替身，测试不读写用户文档。
function installMock() {
  const callbacks = new Map()
  const listeners = new Map()
  const lines = 'text\r\n\r\n'.repeat(35)
  const doc = [
    '# Start', lines, '## Middle', 'A.b', '[Needle](https://example.org/Only.Source)',
    lines, '## End', '### Child', 'a.B'
  ].join('\r\n\r\n')
  window.writes = []
  window.saved = []
  window.isTauri = !location.search.includes('browser')
  if (!window.isTauri) localStorage.setItem('recent', JSON.stringify(['D:/Docs/Start.md']))
  const confirm = window.confirm.bind(window)
  window.confirm = async message => confirm(message)
  window.emitFixture = (event, payload) => listeners.get(event)?.({ event, payload })
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} }
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' } },
    transformCallback(fn) {
      const id = callbacks.size + 1
      callbacks.set(id, fn)
      return id
    },
    async invoke(cmd, args) {
      switch (cmd) {
        case 'plugin:event|listen':
          listeners.set(args.event, callbacks.get(args.handler))
          return args.handler
        case 'plugin:event|unlisten':
          listeners.delete(args.event)
          return
        case 'plugin:window|destroy': window.closedCleanly = true; return
        case 'plugin:window|close':
          window.closedCleanly = !listeners.has('tauri://close-requested')
          return
        case 'get_startup_files': return ['D:/Docs/Start.md']
        case 'list_dir_entries': return []
        case 'read_markdown_file':
          if (args.path.endsWith('Start.md')) return '# Home'
          if (args.path.endsWith('Cjk.md')) return [
            '当调用函数 `f(实参)` 时，编译器需要决定**实参（Actual Parameter）**和**形参（Formal Parameter）**之间如何建立绑定。',
            '**中间表示 (IR)**把前端',
            '**实参（`a`）**和**形参（`b`）**',
            '中文**（注释）**中文，**词（注释）**，中文',
            '中文***重要（提示）***说明',
            '负例：a * b * c 与 2 * 3 = 6 与 ** foo ** 与 `**code**`'
          ].join('\n\n')
          if (args.path.endsWith('SafeHtml.md')) return [
            '<details>',
            '<summary>点击查看解析</summary>',
            '',
            '答案：B',
            '**解析**：`static` 表示存储位置可在编译期确定。',
            '</details>',
            '',
            '<details open> <summary>默认展开</summary>',
            '1. **静态作用域输出：`10`**。`f()` 位于全局。',
            '2. **动态作用域输出：`20`**。调用栈 `main → g → f`。',
            '3. 代码项',
            '   ```c',
            '   int x = 1;',
            '   ```',
            '</details>',
            '',
            '快捷键 <kbd>Ctrl</kbd>+<kbd>S</kbd>，水 H<sub>2</sub>O，平方 x<sup>2</sup>，换行A<br>换行B',
            '',
            '第一行\n第二行',
            '',
            '负例：<script>alert(1)</script> <iframe></iframe> <kbd onclick="x()">no</kbd> 泛型 List<T> 与 <token>'
          ].join('\n')
          if (args.path.endsWith('Suite.md')) return [
            '## 小节',
            '',
            '## 小节',
            '',
            '行内美元 $a + b$，行内括号 \\(c + d\\)，带空格 \\( e + f \\)，代码 `\\(code\\)`。',
            '',
            '$$x^2 + y^2$$',
            '',
            '\\[E = mc^2\\]',
            '',
            '\\[',
            '\\int_0^1 x\\,dx',
            '\\]',
            '',
            '| 列1 | 列2 |',
            '| --- | --- |',
            '| A | B |',
            '',
            '删除线 ~~old~~，自动链接 https://example.org/auto',
            '',
            '- [x] 已完成',
            '- [ ] 未完成',
            '',
            '> [!NOTE]',
            '> 提示正文',
            '',
            '> [!WARNING]',
            '> 警告正文',
            '',
            '> 普通引用',
            '',
            '![图](./a.png) 与 [bad](javascript:alert(1))',
            '',
            '```js',
            'const x = 1',
            '// \\[notmath\\]',
            '```',
            '',
            '```mermaid',
            'flowchart LR',
            '  A --> B',
            '```'
          ].join('\n')
          return doc
        case 'write_markdown_file':
          window.writes.push(args)
          return new Promise(resolve => {
            window.finishSave = () => {
              window.finishSave = undefined
              window.saved.push(args.content)
              resolve()
            }
          })
        case 'search_dir_markdown':
          return Array.from({ length: 20 }, (_, i) => ({
            name: i + '.md', path: 'D:/Docs/' + i + '.md', line: 1, snippet: args.query
          }))
      }
    }
  }
}

test('Edge reader interactions', { skip: !process.env.VEKMD_UI }, async t => {
  const server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  t.after(() => server.httpServer.close())
  const browser = await chromium.launch({ channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', error => errors.push(error))
  await page.addInitScript(installMock)
  const url = 'http://127.0.0.1:' + server.httpServer.address().port
  await page.goto(url)
  await page.waitForSelector('article #home')
  const press = key => page.keyboard.press(key)
  const counter = text => page.waitForSelector('.search span:text-is("' + text + '")')
  const active = title => page.waitForSelector('.toc .active[title="' + title + '"]')
  const highlights = () => page.evaluate(() => [...CSS.highlights.keys()])
  const startSearch = async (query = ' a.b ') => {
    await press('Control+Shift+f')
    await page.locator('.gs-panel input').fill(query)
    await page.waitForSelector('.gs-item.active[title$="/0.md"]')
  }

  await t.test('global navigation, preview highlights and wrapping', async () => {
    await startSearch()
    await press('ArrowUp')
    await page.waitForSelector('.gs-item.active[title$="/19.md"]')
    assert.ok(await page.locator('.gs-list').evaluate(el => el.scrollTop > 0))
    await press('ArrowDown')
    await page.waitForSelector('.gs-item.active[title$="/0.md"]')
    await page.locator('.gs-item').nth(2).hover()
    await press('Enter')
    await page.waitForSelector('.tab.active [title="D:/Docs/2.md"]')
    await counter('1/2')
    assert.equal(await page.locator('.search input').inputValue(), 'a.b')
    assert.deepEqual(await highlights(), ['vekmd-results', 'vekmd-current'])
    await press('Shift+Enter')
    await counter('2/2')
    await press('Control+e')
    await page.waitForSelector('.cm-selectionBackground')
    assert.deepEqual(await highlights(), [])
    await press('Escape')
  })

  await t.test('raw literal matches, CRLF offsets and focus', async () => {
    await press('Control+f')
    await page.locator('.search input').fill('a.b')
    await counter('0/2')
    await press('Enter')
    await counter('1/2')
    await page.waitForSelector('.cm-selectionBackground')
    assert.ok(await page.locator('.search input').evaluate(el => el === document.activeElement))
    await press('Enter')
    await counter('2/2')
    await page.waitForFunction(() => document.querySelector('.cm-scroller').scrollTop > 0)
    await press('Shift+Enter')
    await counter('1/2')
    await press('Escape')
    await page.locator('.cm-content').focus()
    await page.waitForFunction(() => window.getSelection().toString() === 'A.b')
    await startSearch()
    await page.locator('.gs-item').nth(2).click()
    await counter('1/2')
    await page.waitForSelector('.cm-selectionBackground')
    await press('Control+e')
    await counter('1/2')
    await press('Escape')
    assert.deepEqual(await highlights(), [])
  })

  async function repeatSingleMatch(scroller, selection) {
    await counter('1/1')
    const located = () => page.waitForFunction(([root, target]) => {
      const el = document.querySelector(root)
      if (!el?.scrollTop) return false
      const rect = target
        ? document.querySelector(target)?.getBoundingClientRect()
        : CSS.highlights.get('vekmd-current')?.values().next().value?.getBoundingClientRect()
      return rect && rect.top >= el.getBoundingClientRect().top && rect.bottom <= el.getBoundingClientRect().bottom
    }, [scroller, selection])
    await located()
    for (const action of ['Enter', 'Shift+Enter', '上一个', '下一个']) {
      await page.locator(scroller).evaluate(el => { el.scrollTop = 0 })
      await page.waitForFunction(root => document.querySelector(root).scrollTop === 0, scroller)
      if (action.endsWith('Enter')) await press(action)
      else await page.locator('.search button[title^="' + action + '"]').click()
      await located()
    }
  }

  await t.test('single preview match, manual search and source-only global result', async () => {
    await press('Control+f')
    await page.locator('.search input').fill('Needle')
    await repeatSingleMatch('.reader-scroll')
    await page.locator('.search input').fill('only.source')
    await page.waitForFunction(() => CSS.highlights.get('vekmd-results')?.size === 0)
    await counter('0/0')
    await press('Escape')

    await startSearch('only.source')
    await press('Enter')
    await page.waitForSelector('.tab.active [title="D:/Docs/0.md"]')
    await page.waitForSelector('.search input:focus')
    await repeatSingleMatch('.cm-scroller', '.cm-selectionBackground')
    await press('Escape')
    await page.locator('.cm-content').focus()
    await page.waitForFunction(() => window.getSelection().toString() === 'Only.Source')
    await page.locator('.tab-name[title="D:/Docs/2.md"]').click()
    await page.waitForSelector('article #middle')
  })

  await t.test('preview reading position follows both edit shortcuts', async () => {
    for (const switchToEdit of [
      () => press('Control+e'),
      async () => {
        await page.locator('.breadcrumb-bar').hover()
        await page.locator('.seg-btn:text-is("Edit")').click()
      }
    ]) {
      const range = await page.locator('article #middle').evaluate(el => {
        el.scrollIntoView({ block: 'start', behavior: 'instant' })
        return [el.dataset.line, el.dataset.lineEnd]
      })
      assert.deepEqual(range, ['75', '75'])
      await switchToEdit()
      await page.waitForFunction(() => {
        const scroller = document.querySelector('.cm-scroller')
        if (!scroller?.scrollTop) return false
        const top = scroller.getBoundingClientRect().top
        return [...scroller.querySelectorAll('.cm-line')].some(line => {
          const offset = line.getBoundingClientRect().top - top
          return offset >= 0 && offset < 60 && line.textContent.includes('## Middle')
        })
      })
      await press('Control+e')
      await page.waitForSelector('article #middle')
    }

    await page.locator('.reader-scroll').evaluate(el => { el.scrollTop = 0 })
    await press('Control+e')
    assert.equal(await page.locator('.cm-scroller').evaluate(el => el.scrollTop), 0)
    await press('Control+e')
    await page.waitForSelector('article #middle')
  })

  await t.test('cached tabs never reuse a previous preview scroll request', async () => {
    const selectTab = name => page.locator('.tab-name[title="D:/Docs/' + name + '.md"]').click()
    await page.locator('article #middle').evaluate(el => el.scrollIntoView({ behavior: 'instant' }))
    await press('Control+e')
    await page.waitForFunction(() => document.querySelector('.cm-scroller')?.scrollTop > 0)

    // Remount both a different raw document and the original via a cached preview.
    for (const name of ['0', '2']) {
      await selectTab('Start')
      await page.waitForSelector('article #home')
      await selectTab(name)
      await page.waitForSelector('.cm-content:focus')
      const position = await page.locator('.cm-scroller').evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        return [el.scrollTop, el.querySelector('.cm-activeLine')?.textContent]
      })
      assert.deepEqual(position, [0, '# Start'])
    }
    await press('Control+e')
    await page.waitForSelector('article #middle')
  })

  await t.test('outline follows scroll, skips folded headings and holds click selection', async () => {
    await page.locator('#middle').evaluate(el => el.scrollIntoView())
    await active('Middle')
    // End 无法滚到视口顶部，抵达页底后应从点击的 End 同步到最后可见的 Child。
    await page.locator('.toc [title="End"]').click()
    await active('End')
    await active('Child')
    // 已在页底时再次跳转没有滚动事件，交互打断必须在下一帧同步。
    for (const type of ['wheel', 'pointerdown']) {
      const title = await page.evaluate(async eventType => {
        document.querySelector('.toc [title="End"]').click()
        await Promise.resolve()
        const clicked = document.querySelector('.toc .active').title
        const event = eventType === 'wheel' ? new WheelEvent(eventType) : new PointerEvent(eventType)
        document.querySelector('.reader-scroll').dispatchEvent(event)
        await new Promise(resolve => requestAnimationFrame(resolve))
        await Promise.resolve()
        return [clicked, document.querySelector('.toc .active').title]
      }, type)
      assert.deepEqual(title, ['End', 'Child'])
    }
    await page.locator('article #end').click()
    await active('End')
    await page.locator('.toc [title="Start"]').click()
    await active('Start')
    await page.waitForFunction(() => document.querySelector('.reader-scroll').scrollTop === 0)
    await active('Start')
  })

  await t.test('dirty paths, cache pressure, pending save and close confirmation', async () => {
    await press('Control+e')
    await page.waitForSelector('.cm-content:focus')
    await page.keyboard.insertText('draft')
    await page.waitForSelector('.dirty-dot')
    await page.evaluate(() => window.emitFixture('file-changed', 'd:\\DOCS\\2.MD'))
    await page.waitForSelector('.toast:has-text("外部修改")')
    for (let i = 3; i <= 15; i++) {
      const path = 'D:/Docs/' + i + '.md'
      await page.evaluate(p => window.emitFixture('open-files', [p]), path)
      await page.waitForSelector('.tab.active [title="' + path + '"]')
      await page.waitForSelector('article')
    }
    await page.locator('.tab-name[title="D:/Docs/2.md"]').click()
    await page.waitForSelector('.cm-line:has-text("draft")')
    await press('Control+s')
    await page.waitForFunction(() => !!window.finishSave)
    await page.keyboard.insertText('more')
    await page.evaluate(() => window.finishSave())
    await page.waitForSelector('.dirty-dot')
    page.once('dialog', dialog => dialog.dismiss())
    await press('Control+w')
    await page.waitForSelector('.tab.active .dirty-dot')
    const requestClose = () => page.evaluate(() => window.emitFixture('tauri://close-requested'))
    page.once('dialog', dialog => dialog.dismiss())
    await requestClose()
    assert.equal(await page.evaluate(() => window.closedCleanly), undefined)
    page.once('dialog', dialog => dialog.accept())
    await requestClose()
    assert.equal(await page.evaluate(() => window.closedCleanly), true)
  })
  await t.test('Ctrl+S serializes snapshots and beforeunload blocks until the last save', async () => {
    const web = await browser.newPage()
    web.setDefaultTimeout(6000)
    await web.addInitScript(installMock)
    await web.goto(url + '?browser')
    const prevented = () => web.evaluate(() =>
      !window.dispatchEvent(new Event('beforeunload', { cancelable: true })))
    assert.equal(await prevented(), false)
    await web.locator('.recent-section button').click()
    await web.waitForSelector('article')
    await web.keyboard.press('Control+e')
    await web.waitForSelector('.cm-content:focus')
    await web.keyboard.insertText('A')
    await web.waitForSelector('.dirty-dot')
    assert.equal(await prevented(), true)
    await web.keyboard.press('Control+s')
    await web.waitForFunction(() => !!window.finishSave)
    await web.keyboard.insertText('B')
    await web.keyboard.press('Control+s')
    const first = { path: 'D:/Docs/Start.md', content: 'A# Home' }
    const second = { ...first, content: 'AB# Home' }
    assert.deepEqual(await web.evaluate(() => window.writes), [first])
    await web.evaluate(() => window.finishSave())
    await web.waitForFunction(() => window.writes.length >= 2)
    assert.deepEqual(await web.evaluate(() => window.writes), [first, second])
    assert.deepEqual(await web.evaluate(() => window.saved), [first.content])
    assert.equal(await prevented(), true)
    await web.waitForSelector('.dirty-dot')
    await web.evaluate(() => window.finishSave())
    await web.waitForSelector('.dirty-dot', { state: 'detached' })
    assert.deepEqual(await web.evaluate(() => window.saved), [first.content, second.content])
    assert.deepEqual(await web.evaluate(() => window.writes), [first, second])
    assert.equal(await prevented(), false)
    await web.close()
  })
  await t.test('CJK emphasis delimiter pairing in rendered DOM', async () => {
    await page.evaluate(() => window.emitFixture('open-files', ['D:/Docs/Cjk.md']))
    await page.waitForSelector('.tab.active [title="D:/Docs/Cjk.md"]')
    await page.waitForSelector('article strong')
    const result = await page.evaluate(() => {
      const paras = [...document.querySelectorAll('article > p')]
      const strongs = p => [...p.querySelectorAll('strong')].map(el => el.textContent)
      const ems = p => [...p.querySelectorAll('em')].map(el => el.textContent)
      return {
        p0: { strongs: strongs(paras[0]), hasRawStars: paras[0].textContent.includes('**') },
        p1: { strongs: strongs(paras[1]), hasRawStars: paras[1].textContent.includes('**') },
        p2: { strongs: strongs(paras[2]), hasRawStars: paras[2].textContent.includes('**') },
        p3: { strongs: strongs(paras[3]), hasRawStars: paras[3].textContent.includes('**') },
        p4: { strongs: strongs(paras[4]), ems: ems(paras[4]), hasRawStars: paras[4].textContent.includes('*') },
        p5: { strongCount: paras[5].querySelectorAll('strong').length, text: paras[5].textContent }
      }
    })
    assert.deepEqual(result.p0, {
      strongs: ['实参（Actual Parameter）', '形参（Formal Parameter）'],
      hasRawStars: false
    })
    assert.deepEqual(result.p1, { strongs: ['中间表示 (IR)'], hasRawStars: false })
    assert.deepEqual(result.p2, { strongs: ['实参（a）', '形参（b）'], hasRawStars: false })
    assert.deepEqual(result.p3, { strongs: ['（注释）', '词（注释）'], hasRawStars: false })
    assert.deepEqual(result.p4, { strongs: ['重要（提示）'], ems: ['重要（提示）'], hasRawStars: false })
    assert.equal(result.p5.strongCount, 0)
    assert.ok(result.p5.text.includes('a * b * c'))
    assert.ok(result.p5.text.includes('2 * 3 = 6'))
    assert.ok(result.p5.text.includes('** foo **'))
  })
  await t.test('safe HTML allowlist renders details/summary/kbd/sub/sup/br and escapes unsafe tags', async () => {
    await page.evaluate(() => window.emitFixture('open-files', ['D:/Docs/SafeHtml.md']))
    await page.waitForSelector('.tab.active [title="D:/Docs/SafeHtml.md"]')
    await page.waitForSelector('article details')
    const res = await page.evaluate(() => {
      const article = document.querySelector('article')
      const details = [...article.querySelectorAll('details')]
      const paras = [...article.querySelectorAll(':scope > p')]
      return {
        count: details.length,
        ranges: details.map(el => [el.dataset.line, el.dataset.lineEnd]),
        innerMapping: !!article.querySelector('details [data-line], details [data-line-end]'),
        firstOpen: details[0]?.open,
        firstSummary: details[0]?.querySelector('summary')?.textContent,
        firstStrong: details[0]?.querySelector('strong')?.textContent,
        firstStrongCount: details[0]?.querySelectorAll('strong').length ?? 0,
        firstText: details[0]?.querySelector('p')?.textContent ?? '',
        secondOpen: details[1]?.open,
        secondHasCode: !!details[1]?.querySelector('pre code'),
        secondItems: [...(details[1]?.querySelectorAll('ol > li') ?? [])].map(li => li.textContent.trim().replace(/\s+/g, ' ')),
        kbds: [...(paras[0]?.querySelectorAll('kbd') ?? [])].map(el => el.textContent),
        sub: paras[0]?.querySelector('sub')?.textContent,
        sup: paras[0]?.querySelector('sup')?.textContent,
        brCount: paras[0]?.querySelectorAll('br').length ?? 0,
        softBreakBr: paras[1]?.querySelectorAll('br').length ?? 0,
        hasScript: !!article.querySelector('script'),
        hasIframe: !!article.querySelector('iframe'),
        negText: paras[2]?.textContent ?? '',
        negHasKbd: !!paras[2]?.querySelector('kbd')
      }
    })
    assert.equal(res.count, 2)
    assert.deepEqual(res.ranges, [['1', '6'], ['8', '15']])
    assert.equal(res.innerMapping, false)
    assert.equal(res.firstOpen, false)
    assert.equal(res.firstSummary, '点击查看解析')
    assert.equal(res.firstStrong, '解析')
    assert.equal(res.firstStrongCount, 1)
    assert.equal(res.firstText.match(/编译期确定/g)?.length ?? 0, 1)
    assert.equal(res.secondOpen, true)
    assert.equal(res.secondHasCode, true)
    assert.equal(res.secondItems[0], '静态作用域输出：10。f() 位于全局。')
    assert.equal(res.secondItems[1], '动态作用域输出：20。调用栈 main → g → f。')
    assert.deepEqual(res.kbds, ['Ctrl', 'S'])
    assert.equal(res.sub, '2')
    assert.equal(res.sup, '2')
    assert.equal(res.brCount, 1)
    assert.equal(res.softBreakBr, 1)
    assert.equal(res.hasScript, false)
    assert.equal(res.hasIframe, false)
    assert.equal(res.negHasKbd, false)
    assert.ok(res.negText.includes('<script>alert(1)</script>'))
    assert.ok(res.negText.includes('List<T>'))
    assert.ok(res.negText.includes('<token>'))
  })
  await t.test('community Markdown regression suite (math, GFM, alerts, anchors, code, security)', async () => {
    await page.evaluate(() => window.emitFixture('open-files', ['D:/Docs/Suite.md']))
    await page.waitForSelector('.tab.active [title="D:/Docs/Suite.md"]')
    await page.waitForSelector('article .katex')
    const r = await page.evaluate(() => {
      const a = document.querySelector('article')
      const mathP = [...a.querySelectorAll('p')].find(p => p.textContent.includes('行内美元'))
      const inlineKatex = mathP?.querySelectorAll('.katex').length ?? 0
      const inlineCodeText = mathP?.querySelector('code')?.textContent ?? ''
      const displayKatex = a.querySelectorAll('.katex-display').length
      const allKatex = a.querySelectorAll('.katex').length
      const h2Ids = [...a.querySelectorAll('h2')].map(h => h.id)
      const tableCells = [...a.querySelectorAll('table th, table td')].map(el => el.textContent.trim())
      const delText = a.querySelector('del')?.textContent ?? ''
      const autoLink = a.querySelector('a[data-link="https://example.org/auto"]')
      const checkboxes = [...a.querySelectorAll('input[type="checkbox"]')].map(el => el.checked)
      const alerts = [...a.querySelectorAll('blockquote.alert')].map(b => ({
        cls: b.className,
        title: b.querySelector('.alert-title')?.textContent?.trim()
      }))
      const plainQuote = a.querySelectorAll('blockquote:not(.alert)').length
      const img = a.querySelector('img[data-source="./a.png"]')
      const badLink = [...a.querySelectorAll('a')].find(el => el.textContent === 'bad')
      const jsCode = a.querySelector('.code-wrap code')?.textContent ?? ''
      const hasJsKeyword = !!a.querySelector('.code-wrap .hljs-keyword')
      const hasMermaid = !!a.querySelector('pre.diagram')
      return {
        inlineKatex,
        inlineCodeText,
        displayKatex,
        allKatex,
        h2Ids,
        tableCells,
        delText,
        autoHref: autoLink?.getAttribute('href'),
        checkboxes,
        alerts,
        plainQuote,
        imgHasRawSrc: img?.hasAttribute('src') ?? null,
        badHref: badLink?.getAttribute('href') ?? null,
        jsCode,
        hasJsKeyword,
        hasMermaid
      }
    })
    assert.deepEqual(r.h2Ids, ['小节', '小节-1'])
    assert.equal(r.inlineKatex, 3)
    assert.equal(r.inlineCodeText, '\\(code\\)')
    assert.equal(r.displayKatex, 3)
    assert.equal(r.allKatex, 6)
    assert.deepEqual(r.tableCells, ['列1', '列2', 'A', 'B'])
    assert.equal(r.delText, 'old')
    assert.equal(r.autoHref, '#')
    assert.deepEqual(r.checkboxes, [true, false])
    assert.deepEqual(r.alerts, [
      { cls: 'alert note', title: 'NOTE' },
      { cls: 'alert warning', title: 'WARNING' }
    ])
    assert.equal(r.plainQuote, 1)
    assert.equal(r.imgHasRawSrc, false)
    assert.ok(!String(r.badHref ?? '').toLowerCase().startsWith('javascript:'))
    assert.ok(r.jsCode.includes('\\[notmath\\]'))
    assert.equal(r.hasJsKeyword, true)
    assert.equal(r.hasMermaid, true)
  })
  assert.deepEqual(errors, [])
})
