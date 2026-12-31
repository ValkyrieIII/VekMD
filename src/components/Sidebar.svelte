<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import { invoke } from '@tauri-apps/api/core'
  import { basename, dirname, pathKey } from '../lib/links'
  import type { Action, DirEntry } from '../types'

  let { root, active, recent, recentFolders, visible, dispatch, open, onUp, onEnter, report }: {
    root: string
    active: string
    recent: string[]
    recentFolders: string[]
    visible: boolean
    dispatch: (action: Action) => void
    open: (path: string) => void
    onUp: () => void
    onEnter: (dir: string) => void
    report: (message: string) => void
  } = $props()

  let canGoUp = $derived(!!root && dirname(root) !== root)

  let filter = $state('')
  const entries = new SvelteMap<string, DirEntry[]>()
  const expanded = new SvelteSet<string>()
  const pending = new SvelteMap<string, Promise<void>>()
  const collapsedMatches = new SvelteSet<string>()
  let generation = 0
  let revealId = 0
  let tree: HTMLDivElement
  let query = $derived(pathKey(filter.trim()))
  let allFiles = $state.raw<string[] | null | undefined>()
  let scanning = $state(false)

  function load(dir: string): Promise<void> {
    const existing = pending.get(dir)
    if (existing) return existing
    const request = generation
    const task = invoke<DirEntry[]>('list_dir_entries', { dir }).then(children => {
      if (request === generation) entries.set(dir, children)
    }).catch(error => {
      if (request !== generation) return
      expanded.delete(dir)
      entries.delete(dir)
      report(String(error))
    }).finally(() => {
      if (request === generation) pending.delete(dir)
    })
    pending.set(dir, task)
    return task
  }

  function invalidate() {
    generation++
    pending.clear()
    allFiles = undefined
    scanning = false
    closeMenus()
  }

  $effect(() => {
    const dir = root
    untrack(() => {
      invalidate()
      entries.clear()
      expanded.clear()
      filter = ''
      if (dir) void load(dir)
    })
  })

  function folderKey(dir: string) {
    return pathKey(dir).replace(/\/+$/, '')
  }

  function exactKey(path: string) {
    return path.replaceAll('\\', '/').replace(/\/+$/, '')
  }

  function inside(file: string) {
    const prefix = folderKey(root) + '/'
    const key = pathKey(file)
    return !!root && key.startsWith(prefix) && key.length > prefix.length
  }

  async function refresh() {
    invalidate()
    const request = generation
    // 折叠的父目录下也可能保留展开的子目录，刷新时一并核对父子关系。
    const dirs = new Set([root])
    for (const path of expanded) {
      for (let dir = path; inside(dir); dir = dirname(dir)) dirs.add(dir)
    }
    for (const dir of entries.keys()) if (!dirs.has(dir)) entries.delete(dir)
    await Promise.all([...dirs].map(load))
    if (request !== generation) return
    const reachable = new Set([root])
    for (const dir of reachable) {
      for (const child of entries.get(dir) ?? []) {
        if (child.isDir && entries.has(child.path)) reachable.add(child.path)
      }
    }
    for (const dir of dirs) {
      if (!reachable.has(dir)) {
        expanded.delete(dir)
        entries.delete(dir)
      }
    }
  }

  function isExpanded(dir: string) {
    return query ? !collapsedMatches.has(dir) : expanded.has(dir)
  }

  function toggle(dir: string) {
    revealId++
    if (query) {
      if (!collapsedMatches.delete(dir)) collapsedMatches.add(dir)
    } else if (!expanded.delete(dir)) {
      expanded.add(dir)
      if (!entries.has(dir)) void load(dir)
    }
  }

  async function reveal(file: string) {
    const id = ++revealId
    const request = generation
    if (!inside(file)) return
    let dir = root
    // 沿后端返回的路径逐层查找，保留磁盘上的大小写和分隔符。
    const target = pathKey(file)
    const parts = target.slice(folderKey(root).length + 1).split('/')
    const isCurrent = () => request === generation && id === revealId && !query
    for (const [index, name] of parts.entries()) {
      const last = index === parts.length - 1
      const findChild = () => entries.get(dir)?.find(item => last
        ? pathKey(item.path) === target
        : item.isDir && pathKey(item.name) === name)
      // 等待已有请求也算本层已刷新，只有旧缓存未命中时才补载。
      let child = pending.has(dir) ? undefined : findChild()
      if (!child) {
        await load(dir)
        if (!isCurrent()) return
        child = findChild()
      }
      if (!child) return
      if (last) break
      dir = child.path
      expanded.add(dir)
    }
    await tick()
    if (isCurrent()) scrollActive()
  }

  function scrollActive() {
    tree?.querySelector('.tree-row.active')?.scrollIntoView({ block: 'nearest' })
  }

  $effect(() => {
    const file = active
    const dir = root
    untrack(() => {
      if (dir && !query) void reveal(file)
    })
  })

  function locate() {
    filter = ''
    if (inside(active)) void reveal(active)
    else onEnter(dirname(active))
  }

  async function scan(dir: string) {
    const request = generation
    scanning = true
    try {
      const files = await invoke<string[]>('list_dir_markdown', { dir })
      if (request === generation) allFiles = files
    } catch {
      // null 表示扫描失败，此时仍能筛选已加载的文件。
      if (request === generation) allFiles = null
    } finally {
      if (request === generation) scanning = false
    }
  }

  $effect(() => {
    if (query && root && allFiles === undefined && !scanning) void scan(root)
  })

  $effect(() => {
    if (query) revealId++
    untrack(() => collapsedMatches.clear())
  })

  function matchingTree(files: string[]) {
    const children = new Map<string, DirEntry[]>()
    const seen = new Set<string>()
    const base = folderKey(root)
    const rootKey = exactKey(root)
    for (const file of files) {
      if (!inside(file) || !pathKey(file).slice(base.length + 1).includes(query)) continue
      let path = file
      while (folderKey(path) !== base) {
        const nodeKey = exactKey(path)
        if (seen.has(nodeKey)) break
        seen.add(nodeKey)
        const parent = dirname(path)
        const key = folderKey(parent) === base ? rootKey : exactKey(parent)
        const items = children.get(key) ?? []
        items.push({ path, name: basename(path), isDir: path !== file })
        children.set(key, items)
        path = parent
      }
    }
    for (const items of children.values()) {
      items.sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
        const aLower = a.name.toLowerCase()
        const bLower = b.name.toLowerCase()
        return aLower < bLower ? -1 : aLower > bLower ? 1 : 0
      })
    }
    return children
  }

  let matches = $derived.by(() => {
    if (!query) return
    const files = allFiles === null
      ? [...entries.values()].flat().filter(item => !item.isDir).map(item => item.path)
      : allFiles ?? []
    return matchingTree(files)
  })

  type Row = { depth: number, entry: DirEntry, unfolded: boolean, message?: never }
    | { depth: number, entry?: never, unfolded?: never, message: string }

  let rows = $derived.by(() => {
    const result: Row[] = []
    function visit(dir: string, depth: number) {
      const items = matches ? matches.get(exactKey(dir)) : entries.get(dir)
      if (!matches && pending.has(dir)) result.push({ depth, message: '正在加载…' })
      else if (!matches && items?.length === 0) result.push({ depth, message: '无 Markdown 文件' })
      for (const entry of items ?? []) {
        const unfolded = entry.isDir && isExpanded(entry.path)
        result.push({ entry, depth, unfolded })
        if (unfolded) visit(entry.path, depth + 1)
      }
    }
    if (root) visit(root, 0)
    if (root && matches && !result.length) {
      result.push({ depth: 0, message: allFiles === undefined ? '正在加载…' : '无匹配文件' })
    }
    return result
  })
  let count = $derived(rows.filter(row => row.entry && !row.entry.isDir).length)

  $effect(() => {
    if (!visible) {
      closeMenus()
      return
    }
    if (active && (!query || rows.some(row => row.entry && pathKey(row.entry.path) === pathKey(active)))) {
      void tick().then(scrollActive)
    }
  })

  let sidebar: HTMLElement
  let dropdown = $state(false)
  let context = $state<{ dir: string, x: number, y: number }>()

  function closeMenus() {
    context = undefined
    dropdown = false
  }

  function dismiss(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    if (!event.target.closest('.sidebar-menu')) {
      context = undefined
      if (!event.target.closest('.sidebar-root-name')) dropdown = false
    }
  }

  function showContext(event: MouseEvent, dir: string) {
    event.preventDefault()
    dropdown = false
    const rect = sidebar.getBoundingClientRect()
    context = {
      dir,
      x: Math.max(0, Math.min(event.clientX - rect.left, rect.width - 135)),
      y: Math.max(0, Math.min(event.clientY - rect.top, rect.height - 72))
    }
  }

  function enter(dir: string) {
    closeMenus()
    onEnter(dir)
  }
</script>

<svelte:window onpointerdown={dismiss} onkeydown={event => { if (event.key === 'Escape') closeMenus() }} />

<aside bind:this={sidebar} class={['sidebar', { hidden: !visible }]}>
  <div class="sidebar-head">
    <button class="sidebar-root-name" title={root} aria-expanded={dropdown}
      onclick={() => { dropdown = !dropdown; context = undefined }}>
      <span>{basename(root) || 'Explorer'}</span>
      <svg class="icon" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    {#if dropdown}
      <div class="sidebar-menu folder-menu">
        {#each recentFolders as dir (dir)}
          <button title={dir} aria-current={folderKey(dir) === folderKey(root)} onclick={() => enter(dir)}>
            <span>{basename(dir)}</span>
            <small>{dir}</small>
          </button>
        {/each}
        <button onclick={() => { closeMenus(); dispatch('folder') }}>打开其他文件夹…</button>
      </div>
    {/if}
    <div class="sidebar-tools">
      <button class="icon-btn" title="上级目录" disabled={!canGoUp} onclick={onUp}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
      </button>
      <button class="icon-btn" title="打开文件夹…" onclick={() => dispatch('folder')}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
      </button>
      <button class="icon-btn" title="定位当前文件" disabled={!active} onclick={locate}>
        <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>
      </button>
      <button class="icon-btn" title="刷新当前目录" disabled={!root} onclick={refresh}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>
      </button>
      <button class="icon-btn" title="全部折叠" disabled={!!query} onclick={() => { revealId++; expanded.clear() }}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M7 15l5-5 5 5M5 6h14"/></svg>
      </button>
    </div>
  </div>
  <div class="sidebar-filter">
    <input class="filter-input" aria-label="筛选文件" placeholder="Filter files..." bind:value={filter} />
  </div>
  <div class="tree" bind:this={tree}>
    {#if !root}
      <div class="sidebar-empty">
        <p class="sidebar-empty-text">尚未打开文件夹</p>
        <button class="sidebar-empty-btn" onclick={() => dispatch('folder')}>
          <svg class="icon" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span>打开文件夹</span>
        </button>
      </div>
    {/if}
    {#each rows as {entry, depth, message, unfolded}, index (entry?.path ?? index)}
      {#if entry}
        <div class="tree-row-wrap">
          <button class={['tree-row vscode-row', { active: pathKey(entry.path) === pathKey(active) }]}
            title={entry.path} style:padding-left={6 + depth * 14 + 'px'}
            aria-expanded={entry.isDir ? unfolded : undefined}
            oncontextmenu={entry.isDir ? event => showContext(event, entry.path) : undefined}
            onclick={() => entry.isDir ? toggle(entry.path) : open(entry.path)}>
            {#each Array(depth) as _, i (i)}
              <span class="tree-guide" style:left={12 + i * 14 + 'px'} aria-hidden="true"></span>
            {/each}
            {#if entry.isDir}
              <svg class="caret-ico icon" viewBox="0 0 24 24">
                <path d={unfolded ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'}/>
              </svg>
              <svg class="folder-ico icon" viewBox="0 0 24 24">
                {#if unfolded}
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H5l-2 9V7zM5 10h16l-2 9H3l2-9z"/>
                {:else}
                  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                {/if}
              </svg>
            {:else}
              <span class="caret-spacer" aria-hidden="true"></span>
              <svg class="file-ico icon" viewBox="0 0 24 24">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/>
              </svg>
            {/if}
            <span>{entry.name}</span>
          </button>
          {#if entry.isDir}
            <button class="icon-btn tree-root-action" title="设为根目录"
              oncontextmenu={event => showContext(event, entry.path)}
              onclick={event => { event.stopPropagation(); enter(entry.path) }}>
              <svg class="icon" viewBox="0 0 24 24"><path d="M6 18L18 6M7 6h11v11"/></svg>
            </button>
          {/if}
        </div>
      {:else}
        <div class="tree-message" style:padding-left={12 + depth * 14 + 'px'}>{message}</div>
      {/if}
    {/each}
  </div>
  {#if context}
    <div class="sidebar-menu tree-context" style:left={context.x + 'px'} style:top={context.y + 'px'}>
      <button onclick={() => context && enter(context.dir)}>设为根目录</button>
      <button onclick={() => { if (context) toggle(context.dir); closeMenus() }}>
        {isExpanded(context.dir) ? '折叠' : '展开'}
      </button>
    </div>
  {/if}
  <div class="recent-section">
    <div class="recent-head">Recent</div>
    {#each recent.filter(path => pathKey(path) !== pathKey(active)).slice(0, 3) as path (path)}
      <button class="tree-row" title={path} onclick={() => open(path)}>
        <svg class="file-ico icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>
        <span>{basename(path)}</span>
      </button>
    {/each}
  </div>
  <div class="sidebar-footer">
    <span>{count} {count === 1 ? 'file' : 'files'}</span>
    <button class="icon-btn" title="切换明暗主题" onclick={() => dispatch('theme')}>
      <svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1"/></svg>
    </button>
  </div>
</aside>
