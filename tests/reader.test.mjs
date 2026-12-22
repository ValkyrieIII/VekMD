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
        case 'plugin:window|close':
          window.closedCleanly = !listeners.has('tauri://close-requested')
          return
        case 'get_startup_files': return ['D:/Docs/Start.md']
        case 'list_dir_entries': return []
        case 'read_markdown_file': return args.path.endsWith('Start.md') ? '# Home' : doc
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
  assert.deepEqual(errors, [])
})
