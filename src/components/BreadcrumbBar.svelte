<script lang="ts">
  import { invoke } from '@tauri-apps/api/core'
  import { pathKey } from '../lib/links'
  import type { DirEntry, ViewMode } from '../types'

  let { path, mode, outline, changeMode, toggle, onSelectDir, onOpenFile, onCopyPath }: {
    path: string
    mode: ViewMode
    outline: boolean
    changeMode: (mode: ViewMode) => void
    toggle: () => void
    onSelectDir: (dir: string) => void
    onOpenFile: (path: string) => void
    onCopyPath: (path: string) => void
  } = $props()

  let parts = $derived(path.split(/[\\/]/).filter(Boolean))
  let openIndex = $state<number | null>(null)
  let items = $state.raw<DirEntry[]>([])
  let loading = $state(false)
  let bar: HTMLDivElement

  function dirAt(index: number): string {
    const joined = parts.slice(0, index + 1).join('\\')
    return /^[a-z]:$/i.test(joined) ? joined + '\\' : joined
  }

  async function toggleCrumb(index: number) {
    if (openIndex === index) {
      openIndex = null
      return
    }
    openIndex = index
    loading = true
    items = []
    try {
      const result = await invoke<DirEntry[]>('list_dir_entries', { dir: dirAt(index) })
      if (openIndex === index) items = result
    } catch {
      if (openIndex === index) items = []
    } finally {
      if (openIndex === index) loading = false
    }
  }

  function pick(entry: DirEntry) {
    openIndex = null
    if (entry.isDir) onSelectDir(entry.path)
    else onOpenFile(entry.path)
  }

  function isCurrentNext(entry: DirEntry): boolean {
    if (openIndex === null) return false
    const nextName = parts[openIndex + 1]
    return !!nextName && entry.name.toLowerCase() === nextName.toLowerCase()
  }
</script>

<svelte:window
  onpointerdown={event => { if (openIndex !== null && !bar?.contains(event.target as Node)) openIndex = null }}
  onkeydown={event => { if (event.key === 'Escape') openIndex = null }}
/>

<div class="breadcrumb-bar" bind:this={bar}>
  <div class="crumbs" title={path}>
    {#each parts as part, index}
      {#if index}<span class="sep">›</span>{/if}
      {#if index === parts.length - 1}
        <button class="crumb-btn curr" title="点击复制完整路径" onclick={() => { openIndex = null; onCopyPath(path) }}>{part}</button>
      {:else}
        <span class="crumb-wrap" class:open={openIndex === index}>
          <button
            class="crumb-btn"
            class:active={openIndex === index}
            aria-expanded={openIndex === index}
            onclick={() => toggleCrumb(index)}
          >{part}</button>
          {#if openIndex === index}
            <div class="crumb-dropdown" role="menu">
              {#if loading}
                <div class="crumb-empty">加载中…</div>
              {:else if items.length === 0}
                <div class="crumb-empty">（空目录或无 Markdown）</div>
              {:else}
                {#each items as entry (entry.path)}
                  <button
                    class="crumb-item"
                    class:current={isCurrentNext(entry) || (!entry.isDir && pathKey(entry.path) === pathKey(path))}
                    role="menuitem"
                    title={entry.path}
                    onclick={() => pick(entry)}
                  >
                    <svg class="icon crumb-ico" viewBox="0 0 24 24">
                      {#if entry.isDir}
                        <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                      {:else}
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6"/>
                      {/if}
                    </svg>
                    <span class="ellipsis">{entry.name}</span>
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </span>
      {/if}
    {/each}
  </div>
  <div class="crumb-right">
    <div class="seg-toggle" class:pinned={mode === 'raw'}>
      <span class="seg-thumb" class:right={mode === 'raw'} aria-hidden="true"></span>
      <button class="seg-btn" class:active={mode === 'preview'} onclick={() => changeMode('preview')}>Preview</button>
      <button class="seg-btn" class:active={mode === 'raw'} onclick={() => changeMode('raw')}>Edit</button>
    </div>
    <button class="icon-btn outline-toggle" class:active={outline} title="本页大纲 (Ctrl+Shift+O)" onclick={toggle}>
      <svg class="icon" viewBox="0 0 24 24"><path d="M4 6h16M8 12h12M8 18h12"/></svg>
    </button>
  </div>
</div>
