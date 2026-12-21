<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { invoke, isTauri } from '@tauri-apps/api/core'
  import { listen } from '@tauri-apps/api/event'
  import { open } from '@tauri-apps/plugin-dialog'
  import { basename, dirname, isMarkdown, pathKey } from './lib/links'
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
  let reflowing = $state(false)
  let reflowTimer: ReturnType<typeof setTimeout>

  function triggerReflow() {
    reflowing = false
    requestAnimationFrame(() => {
      reflowing = true
      clearTimeout(reflowTimer)
      reflowTimer = setTimeout(() => { reflowing = false }, 180)
    })
  }
  let root = $state(savedSession.root)
  let search = $state(0)
  let quickOpen = $state(false)
  let globalSearch = $state(false)
  let lightbox = $state<{ src: string; alt: string } | null>(null)
  let tabs = $state<Tab[]>(savedSession.tabs)
  let current = $state(savedSession.current)
  let dirtyPaths = $state<string[]>([])
  let selfSavedAt = 0
  let activeTab = $derived(tabs.find(tab => tab.path === current))
  let view = $state<MarkdownView>()
  let source = $state<string>()
  let error = $state('')
  let message = $state('')
  let timer: ReturnType<typeof setTimeout>
  let revision = 0
  // Bounded in-memory cache (12 docs) so tab switching is instant; invalidated on file-changed.
  const MAX_CACHE = 12
  const cache = new Map<string, string>()

  function putCache(path: string, text: string) {
    const key = pathKey(path)
    cache.delete(key)
    cache.set(key, text)
    if (cache.size > MAX_CACHE) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }

  function report(text: string) {
    message = text
    clearTimeout(timer)
    timer = setTimeout(() => { message = '' }, 3200)
  }

  $effect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    localStorage.setItem('theme', theme)
  })
  $effect(() => {
    document.documentElement.style.setProperty('--doc-font-size', fontSize + 'px')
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
      if (request !== revision || current !== path) return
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

  function close(tab: Tab) {
    if (dirtyPaths.includes(tab.path)) {
      if (!confirm(`${tab.name} 有未保存的修改，确定关闭吗？`)) return
      dirtyPaths = dirtyPaths.filter(p => p !== tab.path)
      cache.delete(pathKey(tab.path))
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
      search = 0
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
    if (!isTauri()) return
    const events = [
      listen<string[]>('open-files', event => openFiles(event.payload)),
      listen<string>('file-changed', event => {
        if (Date.now() - selfSavedAt < 800 && event.payload === current) return
        if (dirtyPaths.includes(event.payload)) {
          report('文件已在外部修改，请先保存或刷新')
          return
        }
        cache.delete(pathKey(event.payload))
        if (event.payload === current) void read(current, '', true)
      })
    ]
    void invoke<string[]>('get_startup_files').then(paths => {
      if (paths.length) openFiles(paths)
      else if (current) void read(current)
    }).catch(reason => report(String(reason)))
    return () => {
      clearTimeout(timer)
      for (const off of events) void off.then(remove => remove())
    }
  })

  function handleEdit(next: string) {
    if (!activeTab || source === next) return
    source = next
    putCache(activeTab.path, next)
    if (!dirtyPaths.includes(activeTab.path)) {
      dirtyPaths = [...dirtyPaths, activeTab.path]
    }
  }

  async function saveCurrent() {
    if (!activeTab || source === undefined) return
    try {
      selfSavedAt = Date.now()
      await invoke('write_markdown_file', { path: activeTab.path, content: source })
      putCache(activeTab.path, source)
      dirtyPaths = dirtyPaths.filter(p => p !== activeTab.path)
      report('已保存 ' + activeTab.name)
    } catch (reason) {
      report('保存失败：' + String(reason))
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
          if (dir) { root = dir; sidebar = true }
          break
        }
        case 'save':
          await saveCurrent()
          break
        case 'sidebar': sidebar = !sidebar; triggerReflow(); break
        case 'outline': outline = !outline; triggerReflow(); break
        case 'theme': theme = theme === 'dark' ? 'light' : 'dark'; break
        case 'search': if (activeTab) search++; break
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
    if (event.key === 'Escape') {
      search = 0
      quickOpen = false
      globalSearch = false
      lightbox = null
    }
    if (!event.ctrlKey || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'e' && !event.shiftKey) {
      event.preventDefault()
      if (activeTab) activeTab.mode = activeTab.mode === 'preview' ? 'raw' : 'preview'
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

  function changeMode(mode: ViewMode) {
    if (activeTab) activeTab.mode = mode
  }
</script>

<svelte:window onkeydown={shortcut} onwheel={handleWheel} />
<div class="shell" class:panel-reflow={reflowing}>
  <TopBar {tabs} active={current} {dirtyPaths} {sidebar} {dispatch} {select} {close} />
  <Sidebar {root} {recent} active={current} visible={sidebar} {dispatch} {report}
    open={path => openFiles([path])}
    onUp={() => { const parent = dirname(root); if (parent && parent !== root) root = parent }}
    onEnter={dir => { root = dir }} />
  <main class="editor-pane">
    <BreadcrumbBar path={current} mode={activeTab?.mode ?? 'preview'} {changeMode}
      outline={outline && activeTab?.mode !== 'raw'} toggle={() => dispatch('outline')}
      onSelectDir={dir => { root = dir; sidebar = true }}
      onOpenFile={p => openFiles([p])}
      onCopyPath={p => { void navigator.clipboard.writeText(p).then(() => report('已复制文件路径')) }} />
    {#if activeTab && source !== undefined}
      <MarkdownView bind:this={view} tab={activeTab} {source} {theme} {outline} {search} {report}
        closeSearch={() => search = 0} open={(path, fragment) => openFiles([path], fragment)}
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
    <GlobalSearch {root} open={p => openFiles([p])} close={() => globalSearch = false} />
  {/if}
  {#if lightbox}
    <Lightbox src={lightbox.src} alt={lightbox.alt} close={() => lightbox = null} />
  {/if}
</div>
