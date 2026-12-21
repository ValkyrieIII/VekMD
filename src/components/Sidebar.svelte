<script lang="ts">
  import { untrack } from 'svelte'
  import { SvelteMap, SvelteSet } from 'svelte/reactivity'
  import { invoke } from '@tauri-apps/api/core'
  import { basename, dirname, pathKey } from '../lib/links'
  import type { Action, DirEntry } from '../types'

  let { root, active, recent, visible, dispatch, open, onUp, onEnter, report }: {
    root: string
    active: string
    recent: string[]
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
  const pending = new SvelteSet<string>()
  let generation = 0

  async function load(dir: string) {
    if (!dir || pending.has(dir)) return
    const request = generation
    pending.add(dir)
    try {
      const children = await invoke<DirEntry[]>('list_dir_entries', { dir })
      if (request === generation) entries.set(dir, children)
    } catch (error) {
      if (request === generation) {
        expanded.delete(dir)
        report(String(error))
      }
    } finally {
      if (request === generation) pending.delete(dir)
    }
  }

  function reset(dir: string) {
    generation++
    entries.clear()
    pending.clear()
    expanded.clear()
    filter = ''
    void load(dir)
  }

  $effect(() => {
    const dir = root
    untrack(() => reset(dir))
  })

  function toggle(dir: string) {
    if (expanded.has(dir)) expanded.delete(dir)
    else {
      expanded.add(dir)
      if (!entries.has(dir)) void load(dir)
    }
  }

  // 搜索只访问已加载的层级，避免输入时递归扫描磁盘。
  let rows = $derived.by(() => {
    const query = filter.trim().toLowerCase()
    const result: { entry: DirEntry, depth: number }[] = []
    function visit(dir: string, depth: number) {
      for (const entry of entries.get(dir) ?? []) {
        if (entry.isDir || entry.name.toLowerCase().includes(query)) result.push({ entry, depth })
        if (entry.isDir && expanded.has(entry.path)) visit(entry.path, depth + 1)
      }
    }
    visit(root, 0)
    return result
  })
  let count = $derived(rows.filter(row => !row.entry.isDir).length)
</script>

<aside class="sidebar" class:hidden={!visible}>
  <div class="sidebar-head">
    <span class="sidebar-root-name" title={root}>{basename(root) || 'Explorer'}</span>
    <div class="sidebar-tools">
      <button class="icon-btn" title="上级目录" disabled={!canGoUp} onclick={onUp}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
      </button>
      <button class="icon-btn" title="打开文件夹…" onclick={() => dispatch('folder')}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
      </button>
      <button class="icon-btn" title="刷新当前目录" disabled={!root} onclick={() => reset(root)}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"/></svg>
      </button>
      <button class="icon-btn" title="全部折叠" onclick={() => expanded.clear()}>
        <svg class="icon" viewBox="0 0 24 24"><path d="M7 15l5-5 5 5M5 6h14"/></svg>
      </button>
    </div>
  </div>
  <div class="sidebar-filter">
    <input class="filter-input" aria-label="筛选文件" placeholder="Filter files..." bind:value={filter} />
  </div>
  <div class="tree">
    {#if !root}
      <div class="sidebar-empty">
        <p class="sidebar-empty-text">尚未打开文件夹</p>
        <button class="sidebar-empty-btn" onclick={() => dispatch('folder')}>
          <svg class="icon" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
          <span>打开文件夹</span>
        </button>
      </div>
    {/if}
    {#if canGoUp}
      <button class="tree-row tree-up" title={'上级目录：' + dirname(root)} onclick={onUp}>
        <svg class="file-ico icon" viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
        <span>..</span>
      </button>
    {/if}
    {#each rows as {entry, depth} (entry.path)}
      <button class="tree-row vscode-row" class:active={pathKey(entry.path) === pathKey(active)}
        title={entry.isDir ? entry.path + '（双击设为根目录）' : entry.path} style:padding-left={6 + depth * 14 + 'px'}
        aria-expanded={entry.isDir ? expanded.has(entry.path) : undefined}
        onclick={() => entry.isDir ? toggle(entry.path) : open(entry.path)}
        ondblclick={() => { if (entry.isDir) onEnter(entry.path) }}>
        {#each Array(depth) as _, i (i)}
          <span class="tree-guide" style:left={12 + i * 14 + 'px'} aria-hidden="true"></span>
        {/each}
        {#if entry.isDir}
          <svg class="caret-ico icon" viewBox="0 0 24 24">
            <path d={expanded.has(entry.path) ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'}/>
          </svg>
          <svg class="folder-ico icon" viewBox="0 0 24 24">
            {#if expanded.has(entry.path)}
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
    {/each}
  </div>
  <div class="recent-section">
    <div class="recent-head">Recent</div>
    {#each recent.filter(path => path !== active).slice(0, 3) as path (path)}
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
