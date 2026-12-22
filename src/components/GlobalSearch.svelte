<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { invoke } from '@tauri-apps/api/core'

  type SearchHit = {
    path: string
    name: string
    line: number
    snippet: string
  }

  let { root, open, close }: {
    root: string
    open: (path: string, query: string) => void
    close: () => void
  } = $props()

  let input: HTMLInputElement
  let list: HTMLDivElement
  let index = $state(0)
  let query = $state('')
  let hits = $state.raw<SearchHit[]>([])
  let loading = $state(false)
  let seq = 0
  let timer: ReturnType<typeof setTimeout>

  onMount(() => {
    input.focus()
    return () => clearTimeout(timer)
  })

  function schedule() {
    clearTimeout(timer)
    const current = ++seq
    const q = input.value.trim()
    hits = []
    index = 0
    if (!q || !root) {
      loading = false
      return
    }
    loading = true
    timer = setTimeout(() => {
      void invoke<SearchHit[]>('search_dir_markdown', { dir: root, query: q })
        .then(res => {
          if (current === seq) hits = res
        })
        .catch(() => {
          if (current === seq) hits = []
        })
        .finally(() => {
          if (current === seq) loading = false
        })
    }, 160)
  }

  function pick(hit: SearchHit) {
    open(hit.path, query.trim())
    close()
  }

  async function handleKey(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (hits[index]) pick(hits[index])
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!hits.length) return
      const delta = event.key === 'ArrowDown' ? 1 : -1
      index = (index + delta + hits.length) % hits.length
      await tick()
      list?.querySelector('.active')?.scrollIntoView({ block: 'nearest' })
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="qo-backdrop" onpointerdown={event => { if (event.target === event.currentTarget) close() }}>
  <div class="qo-panel gs-panel" role="dialog" aria-label="跨文件搜索">
    <input
      bind:this={input}
      bind:value={query}
      class="qo-input"
      type="text"
      placeholder={root ? '在当前工作区搜索 Markdown 内容… (Esc 关闭)' : '请先打开一个文件夹…'}
      disabled={!root}
      oninput={schedule}
      onkeydown={handleKey}
    />
    <div class="qo-list gs-list" bind:this={list}>
      {#if !root}
        <div class="qo-empty">请先在左侧打开文件夹</div>
      {:else if loading}
        <div class="qo-empty">搜索中…</div>
      {:else if query.trim() && hits.length === 0}
        <div class="qo-empty">未找到匹配内容</div>
      {:else if !query.trim()}
        <div class="qo-empty">输入关键词按需检索当前目录（不常驻索引）</div>
      {:else}
        {#each hits as hit, i (hit.path + ':' + hit.line)}
          <!-- 列表重建或键盘滚动也会触发 mouseenter，仅在鼠标移动时改变选中项。 -->
          <button class={['gs-item', { active: i === index }]} title={hit.path}
            onmousemove={() => index = i} onclick={() => pick(hit)}>
            <div class="gs-head">
              <span class="qo-name">{hit.name}</span>
              <span class="qo-meta">:{hit.line}</span>
            </div>
            <div class="gs-snippet">{hit.snippet}</div>
          </button>
        {/each}
      {/if}
    </div>
  </div>
</div>
