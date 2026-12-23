<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { invoke, isTauri } from '@tauri-apps/api/core'
  import { getCurrentWindow, type CloseRequestedEvent } from '@tauri-apps/api/window'
  import { listen, type UnlistenFn } from '@tauri-apps/api/event'
  import { open } from '@tauri-apps/plugin-dialog'
  import { basename, dirname, isMarkdown, pathKey } from './lib/links'
  import { checkAndPreDownload, getReadyUpdate, installAndRestart, type DownloadProgress, type UpdateInfo } from './lib/updater'
  import type { Tab, Theme, Action, ViewMode } from './types'
  import TopBar from './components/TopBar.svelte'
  import Sidebar from './components/Sidebar.svelte'
  import BreadcrumbBar from './components/BreadcrumbBar.svelte'
  import MarkdownView from './components/MarkdownView.svelte'
  import QuickOpen from './components/QuickOpen.svelte'
  import GlobalSearch from './components/GlobalSearch.svelte'
  import Lightbox from './components/Lightbox.svelte'

  type Session = { root: string; current: string; tabs: Tab[] }

  function readRecent(): string[] {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('recent') ?? '[]')
      if (Array.isArray(saved)) return saved.filter(p => typeof p === 'string' && isMarkdown(p))
    } catch { /* 忽略损坏的历史记录 */ }
    return []
  }

  function readSession(): Session {
    try {
      const saved = JSON.parse(localStorage.getItem('session') ?? 'null') as Partial<Session> | null
      if (saved && Array.isArray(saved.tabs)) {
        const validTabs = saved.tabs.filter(
          (t): t is Tab => !!t && typeof t.path === 'string' && isMarkdown(t.path)
        ).map(t => ({
          path: t.path,
          name: basename(t.path),
          mode: t.mode === 'raw' ? 'raw' : 'preview',
          scroll: {
            preview: Number(t.scroll?.preview) || 0,
            raw: Number(t.scroll?.raw) || 0
          }
        })) as Tab[]
        const cur = typeof saved.current === 'string' && validTabs.some(t => t.path === saved.current)
          ? saved.current
          : validTabs[0]?.path ?? ''
        return { root: typeof saved.root === 'string' ? saved.root : '', current: cur, tabs: validTabs }
      }
    } catch { /* 忽略损坏的会话 */ }
    return { root: '', current: '', tabs: [] }
  }

  const savedSession = readSession()
  const savedFont = Number(localStorage.getItem('fontSize'))

  let theme = $state<Theme>(localStorage.getItem('theme') === 'light' ? 'light' : 'dark')
  let fontSize = $state(savedFont >= 11 && savedFont <= 24 ? savedFont : 14)
  let recent = $state(readRecent())
  let sidebar = $state(true)
  let outline = $state(true)
  let contentPulse = $state(false)
  let pulseTimer: ReturnType<typeof setTimeout>
  let updateReady = $state<UpdateInfo | null>(getReadyUpdate())
  let updateProgress = $state<DownloadProgress | null>(null)
  let installingUpdate = $state(false)

  function triggerContentPulse() {
    contentPulse = false
    clearTimeout(pulseTimer)
    requestAnimationFrame(() => {
      contentPulse = true
      pulseTimer = setTimeout(() => { contentPulse = false }, 280)
    })
  }

  function setSidebar(next: boolean) {
    if (next === sidebar) return
    sidebar = next
    triggerContentPulse()
  }

  function setOutline(next: boolean) {
    if (next === outline) return
    outline = next
    triggerContentPulse()
  }
  let root = $state(savedSession.root)
  let search = $state<{ initialQuery: string; focusId: number }>()
  let quickOpen = $state(false)
  let globalSearch = $state(false)
  let lightbox = $state<{ src: string; alt: string } | null>(null)
  let tabs = $state<Tab[]>(savedSession.tabs)
  let current = $state(savedSession.current)
  let dirtyPaths = $state<string[]>([])
  let lastSave: { key: string; time: number } | undefined
  let activeTab = $derived(tabs.find(tab => tab.path === current))
  let view = $state<MarkdownView>()
  let source = $state<string>()
  let error = $state('')
  let message = $state('')
  let timer: ReturnType<typeof setTimeout>
  let revision = 0
  // 未保存的编辑只能从内存恢复，淘汰缓存时必须保留。
  const MAX_CACHE = 12
  const cache = new Map<string, string>()
  const saveQueues = new Map<string, Promise<void>>()

  function trimCache() {
    if (cache.size <= MAX_CACHE) return
    const active = pathKey(current)
    for (const key of cache.keys()) {
      if (key === active || dirtyPaths.includes(key) || saveQueues.has(key)) continue
      cache.delete(key)
      if (cache.size <= MAX_CACHE) break
    }
  }

  function putCache(path: string, text: string) {
    const key = pathKey(path)
    cache.delete(key)
    cache.set(key, text)
    trimCache()
  }

  function report(text: string) {
    message = text
    clearTimeout(timer)
    timer = setTimeout(() => { message = '' }, 3200)
  }

  $effect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('theme', theme)
    if (isTauri()) void getCurrentWindow().setTheme(theme).catch(() => {})
  })
  $effect(() => {
    document.documentElement.style.setProperty('--doc-font-size', fontSize + 'px')
    document.documentElement.style.setProperty('--doc-zoom', String(fontSize / 14))
    localStorage.setItem('fontSize', String(fontSize))
  })
  $effect(() => localStorage.setItem('recent', JSON.stringify(recent)))
  $effect(() => {
    localStorage.setItem('session', JSON.stringify({ root, current, tabs }))
  })

  async function read(path: string, fragment = '', force = false) {
    const key = pathKey(path)
    if (!force && cache.has(key)) {
      const cached = cache.get(key)!
      putCache(path, cached)
      error = ''
      source = cached
      recent = [path, ...recent.filter(item => pathKey(item) !== key)].slice(0, 10)
      if (fragment) {
        await tick()
        view?.jump(fragment)
      }
      return
    }
    const request = ++revision
    error = ''
    try {
      const text = await invoke<string>('read_markdown_file', { path })
      if (request !== revision || current !== path || dirtyPaths.includes(key)) return
      putCache(path, text)
      source = text
      recent = [path, ...recent.filter(item => pathKey(item) !== key)].slice(0, 10)
      if (fragment) {
        await tick()
        if (request === revision) view?.jump(fragment)
      }
    } catch (reason) {
      if (request !== revision) return
      if (source === undefined) error = String(reason)
      else report(String(reason))
    }
  }

  function select(tab: Tab, fragment = '') {
    const key = pathKey(tab.path)
    if (current !== tab.path) {
      search = undefined
      source = cache.get(key)
      current = tab.path
    }
    if (fragment) tab.mode = 'preview'
    const rootKey = pathKey(root).replace(/\/$/, '')
    if (!root || !key.startsWith(rootKey + '/')) root = dirname(current)
    void read(current, fragment)
  }

  function openFiles(paths: string[], fragment = '') {
    let last: Tab | undefined
    for (const path of paths.filter(isMarkdown)) {
      last = tabs.find(tab => pathKey(tab.path) === pathKey(path))
      if (!last) {
        tabs.push({ path, name: basename(path), mode: 'preview', scroll: { preview: 0, raw: 0 } })
        last = tabs[tabs.length - 1]
      }
    }
    if (last) select(last, fragment)
  }

  // Tauri 对话框插件将 window.confirm 替换为异步函数，浏览器则直接返回布尔值。
  async function confirmDiscard(message: string) {
    try {
      return await window.confirm(message)
    } catch (reason) {
      report(String(reason))
      return false
    }
  }

  async function close(tab: Tab) {
    const key = pathKey(tab.path)
    if (dirtyPaths.includes(key)) {
      if (!await confirmDiscard(`${tab.name} 有未保存的修改，确定关闭吗？`)) return
      dirtyPaths = dirtyPaths.filter(p => p !== key)
      cache.delete(key)
    }
    const index = tabs.indexOf(tab)
    if (index < 0) return
    tabs.splice(index, 1)
    if (current !== tab.path) return
    if (tabs.length) select(tabs[Math.min(index, tabs.length - 1)])
    else {
      revision++
      current = ''
      source = undefined
      search = undefined
    }
  }

  // 串行切换监听，避免快速切换标签时旧请求覆盖新请求。
  let watch = Promise.resolve()
  $effect(() => {
    const path = current
    if (!isTauri()) return
    watch = watch.then(async () => {
      if (path !== current) return
      await invoke('unwatch_file')
      if (path) await invoke('watch_file', { path })
    }).catch(reason => report(String(reason)))
  })

  onMount(() => {
    if (!isTauri()) {
      const beforeUnload = (event: BeforeUnloadEvent) => {
        if (dirtyPaths.length) event.preventDefault()
      }
      window.addEventListener('beforeunload', beforeUnload)
      return () => window.removeEventListener('beforeunload', beforeUnload)
    }

    const win = getCurrentWindow()
    let disposed = false
    let closing = false
    let offClose: Promise<UnlistenFn> | undefined = win.onCloseRequested(handleClose)
    async function handleClose(event: CloseRequestedEvent) {
      // Tauri 默认放行会调用 destroy，当前窗口只授权了 close。
      event.preventDefault()
      if (closing || disposed) return
      closing = true
      if (dirtyPaths.length && !await confirmDiscard('有未保存的修改，确定关闭窗口并放弃修改吗？')) {
        closing = false
        return
      }
      if (disposed || !offClose) return
      try {
        const pending = offClose
        offClose = undefined
        const remove = await pending
        await remove()
        await win.close()
      } catch (reason) {
        closing = false
        if (!disposed) offClose = win.onCloseRequested(handleClose)
        report(String(reason))
      }
    }

    const events = [
      listen<string[]>('open-files', event => openFiles(event.payload)),
      listen<string>('file-changed', event => {
        const key = pathKey(event.payload)
        const isCurrent = key === pathKey(current)
        if (saveQueues.has(key) || (lastSave?.key === key && Date.now() - lastSave.time < 800)) return
        if (dirtyPaths.includes(key)) {
          report('文件已在外部修改，请先保存或刷新')
          return
        }
        cache.delete(key)
        if (isCurrent) void read(current, '', true)
      })
    ]
    void invoke<string[]>('get_startup_files').then(paths => {
      if (paths.length) openFiles(paths)
      else if (current) void read(current)
    }).catch(reason => report(String(reason)))
    const updateTimer = setTimeout(() => {
      if (disposed) return
      void checkAndPreDownload(undefined, progress => {
        if (!disposed) updateProgress = progress
      }).then(result => {
        if (!disposed && result.status === 'ready') updateReady = result.info
      })
    }, 3000)
    return () => {
      clearTimeout(timer)
      clearTimeout(updateTimer)
      disposed = true
      void offClose?.then(remove => remove())
      for (const off of events) void off.then(remove => remove())
    }
  })

  function handleEdit(next: string) {
    if (!activeTab || source === next) return
    source = next
    putCache(activeTab.path, next)
    const key = pathKey(activeTab.path)
    if (!dirtyPaths.includes(key)) {
      dirtyPaths = [...dirtyPaths, key]
    }
  }

  async function saveCurrent() {
    if (!activeTab || source === undefined) return
    const { path, name } = activeTab
    const key = pathKey(path)
    const content = source
    // 入队时固定快照。只有队尾能确认保存，避免 A → B → A 时过早清除脏标记。
    const previous = saveQueues.get(key) ?? Promise.resolve()
    const pending = previous.then(async () => {
      try {
        await invoke('write_markdown_file', { path, content })
        lastSave = { key, time: Date.now() }
        if (saveQueues.get(key) !== pending || cache.get(key) !== content) return
        dirtyPaths = dirtyPaths.filter(p => p !== key)
        report('已保存 ' + name)
      } catch (reason) {
        report('保存失败：' + String(reason))
      }
    })
    saveQueues.set(key, pending)
    await pending
    if (saveQueues.get(key) === pending) {
      saveQueues.delete(key)
      trimCache()
    }
  }

  async function dispatch(action: Action) {
    try {
      switch (action) {
        case 'file': {
          const paths = await open({ multiple: true, filters: [
            { name: 'Markdown', extensions: ['md', 'markdown', 'mdown', 'mkd'] }
          ] })
          if (paths) openFiles(paths)
          break
        }
        case 'folder': {
          const dir = await open({ directory: true })
          if (dir) { root = dir; setSidebar(true) }
          break
        }
        case 'save':
          await saveCurrent()
          break
        case 'sidebar': setSidebar(!sidebar); break
        case 'outline': setOutline(!outline); break
        case 'theme': theme = theme === 'dark' ? 'light' : 'dark'; break
        case 'search':
          if (search) search.focusId++
          else if (activeTab) search = { initialQuery: '', focusId: 1 }
          break
        case 'update': {
          if (!isTauri()) {
            report('仅桌面版支持检查更新')
            break
          }
          if (updateReady) {
            report(`发现新版本 v${updateReady.version}，点击右上角按钮重启更新`)
            break
          }
          report('正在检查更新…')
          const result = await checkAndPreDownload(
            version => report(`正在后台下载 v${version}…`),
            progress => { updateProgress = progress }
          )
          if (result.status === 'ready') {
            updateReady = result.info
            report(`VekMD v${result.info.version} 已下载完成，点击右上角按钮重启更新`)
          } else if (result.status === 'up-to-date') {
            report('已是最新版本')
          } else if (result.status === 'error') {
            report('检查更新失败：' + result.message)
          }
          break
        }
        case 'about': report('VekMD · 轻量 Markdown 阅读器'); break
      }
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === 'AbortError')) report(String(reason))
    }
  }

  function setZoom(next: number) {
    const clamped = Math.min(24, Math.max(11, next))
    if (clamped === fontSize) return
    fontSize = clamped
    report(`字号 ${fontSize}px`)
  }

  function handleWheel(event: WheelEvent) {
    if (!event.ctrlKey) return
    event.preventDefault()
    setZoom(fontSize + (event.deltaY < 0 ? 1 : -1))
  }

  function shortcut(event: KeyboardEvent) {
    if (event.defaultPrevented) return
    if (event.key === 'Escape') {
      search = undefined
      quickOpen = false
      globalSearch = false
      lightbox = null
    }
    if (!event.ctrlKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'e' && !event.shiftKey) {
      event.preventDefault()
      if (activeTab) changeMode(activeTab.mode === 'preview' ? 'raw' : 'preview')
      return
    }
    if (key === 'w' && !event.shiftKey) {
      event.preventDefault()
      if (activeTab) close(activeTab)
      return
    }
    if (key === 'p' && !event.shiftKey) {
      event.preventDefault()
      globalSearch = false
      quickOpen = !quickOpen
      return
    }
    if (key === 'f' && event.shiftKey) {
      event.preventDefault()
      quickOpen = false
      globalSearch = !globalSearch
      return
    }
    if (key === '=' || key === '+') {
      event.preventDefault()
      setZoom(fontSize + 1)
      return
    }
    if (key === '-') {
      event.preventDefault()
      setZoom(fontSize - 1)
      return
    }
    if (key === '0') {
      event.preventDefault()
      setZoom(14)
      return
    }
    const actions: Record<string, Action> = {
      o: 'file', k: 'folder', f: 'search', b: 'sidebar', t: 'theme', s: 'save'
    }
    const action = event.shiftKey ? (key === 'o' ? 'outline' : undefined) : actions[key]
    if (!action) return
    event.preventDefault()
    if (!event.repeat) void dispatch(action)
  }

  async function handleRestartToUpdate() {
    if (!updateReady || installingUpdate) return
    if (dirtyPaths.length && !await confirmDiscard('有未保存的修改，重启更新将放弃修改，确定继续吗？')) return
    installingUpdate = true
    try {
      await installAndRestart()
    } catch (reason) {
      installingUpdate = false
      report('更新失败：' + String(reason))
    }
  }

  function changeMode(mode: ViewMode) {
    if (!activeTab || activeTab.mode === mode) return
    view?.prepareModeSwitch(mode)
    activeTab.mode = mode
  }
</script>

<svelte:window onkeydown={shortcut} onwheel={handleWheel} />
<div class="shell" class:panel-pulse={contentPulse}>
  <TopBar {tabs} active={current} {dirtyPaths} {sidebar} {updateReady} {updateProgress} {installingUpdate}
    {dispatch} {select} {close} onUpdate={() => void handleRestartToUpdate()} />
  <Sidebar {root} {recent} active={current} visible={sidebar} {dispatch} {report}
    open={path => openFiles([path])}
    onUp={() => { const parent = dirname(root); if (parent && parent !== root) root = parent }}
    onEnter={dir => { root = dir }} />
  <main class="editor-pane">
    <BreadcrumbBar path={current} mode={activeTab?.mode ?? 'preview'} {changeMode}
      outline={outline && activeTab?.mode !== 'raw'} toggle={() => dispatch('outline')}
      onSelectDir={dir => { root = dir; setSidebar(true) }}
      onOpenFile={p => openFiles([p])}
      onCopyPath={p => { void navigator.clipboard.writeText(p).then(() => report('已复制文件路径')) }} />
    {#if activeTab && source !== undefined}
      <MarkdownView bind:this={view} tab={activeTab} {source} {theme} {outline} {search} {report} {changeMode}
        closeSearch={() => search = undefined} open={(path, fragment) => openFiles([path], fragment)}
        onImage={(src, alt) => lightbox = { src, alt }}
        onEdit={handleEdit}
        onSave={() => void saveCurrent()}
        remember={offset => { if (activeTab) activeTab.scroll[activeTab.mode] = offset }} />
    {:else}
      <div class="empty" style:grid-row="3">
        {#if activeTab}
          {#if error}
            <span>{error}</span>
            <button onclick={() => read(current, '', true)}>重新读取</button>
          {:else}
            <span>正在读取…</span>
          {/if}
        {:else}
          <div class="empty-brand">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none">
              <path d="M4 19L12 4L20 19L16 19L12 11.5L8 19H4Z" fill="currentColor" />
            </svg>
            <div class="empty-title">VekMD</div>
            <div class="empty-sub">轻量 Markdown 阅读器</div>
          </div>
          <div class="empty-actions">
            <button class="empty-btn" onclick={() => dispatch('file')}>
              <svg class="icon" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              <span>打开文件</span>
              <kbd>Ctrl+O</kbd>
            </button>
            <button class="empty-btn" onclick={() => dispatch('folder')}>
              <svg class="icon" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
              <span>打开文件夹</span>
              <kbd>Ctrl+K</kbd>
            </button>
          </div>
        {/if}
      </div>
    {/if}
  </main>
  {#if message}<div class="toast show" role="status">{message}</div>{/if}
  {#if quickOpen}
    <QuickOpen {root} tabs={tabs.map(t => t.path)} {recent}
      open={p => openFiles([p])} close={() => quickOpen = false} />
  {/if}
  {#if globalSearch}
    <GlobalSearch {root} open={(path, initialQuery) => {
      openFiles([path])
      search = { initialQuery, focusId: 1 }
    }} close={() => globalSearch = false} />
  {/if}
  {#if lightbox}
    <Lightbox src={lightbox.src} alt={lightbox.alt} close={() => lightbox = null} />
  {/if}
</div>
