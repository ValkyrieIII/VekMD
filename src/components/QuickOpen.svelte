<script lang="ts">
  import { onMount } from 'svelte'
  import { invoke } from '@tauri-apps/api/core'
  import { basename, pathKey } from '../lib/links'
  import type { DirEntry } from '../types'

  let { root, tabs, recent, open, close }: {
    root: string
    tabs: string[]
    recent: string[]
    open: (path: string) => void
    close: () => void
  } = $props()

  let input: HTMLInputElement
  let query = $state('')
  let index = $state(0)
  let rootFiles = $state.raw<string[]>([])

  onMount(() => {
    input.focus()
    if (root) {
      void invoke<DirEntry[]>('list_dir_entries', { dir: root })
        .then(items => {
          rootFiles = items.filter(e => !e.isDir).map(e => e.path)
        })
        .catch(() => {})
    }
  })

  let candidates = $derived.by(() => {
    const seen = new Set<string>()
    const all: { path: string; name: string; badge: string }[] = []
    const push = (path: string, badge: string) => {
      const k = pathKey(path)
      if (!path || seen.has(k)) return
      seen.add(k)
      all.push({ path, name: basename(path), badge })
    }
    for (const p of tabs) push(p, '已打开')
    for (const p of recent) push(p, '最近')
    for (const p of rootFiles) push(p, '目录')

    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter(item =>
      item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)
    )
  })

  $effect(() => {
    if (index >= candidates.length) index = Math.max(0, candidates.length - 1)
  })

  function pick(item: { path: string } | undefined) {
    if (!item) return
    open(item.path)
    close()
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (candidates.length) index = (index + 1) % candidates.length
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (candidates.length) index = (index - 1 + candidates.length) % candidates.length
    } else if (event.key === 'Enter') {
      event.preventDefault()
      pick(candidates[index])
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="qo-backdrop" onpointerdown={event => { if (event.target === event.currentTarget) close() }}>
  <div class="qo-panel" role="dialog" aria-label="快速打开文件">
    <input
      bind:this={input}
      bind:value={query}
      class="qo-input"
      type="text"
      placeholder="输入文件名快速打开… (↑↓ 选择 · Enter 打开 · Esc 关闭)"
      onkeydown={handleKey}
    />
    <div class="qo-list">
      {#each candidates as item, i (item.path)}
        <button
          class="qo-item"
          class:active={i === index}
          title={item.path}
          onmouseenter={() => index = i}
          onclick={() => pick(item)}
        >
          <span class="qo-name">{item.name}</span>
          <span class="qo-meta">{item.badge}</span>
        </button>
      {:else}
        <div class="qo-empty">没有匹配的文件</div>
      {/each}
    </div>
  </div>
</div>
