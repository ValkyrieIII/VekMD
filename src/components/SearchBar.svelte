<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import type { ViewMode } from '../types'
  import type Editor from './Editor.svelte'

  let { reader, content, source, mode, editor, showSource, initialQuery, focusId, close }: {
    mode: ViewMode
    editor: Editor | undefined
    initialQuery: string
    reader: HTMLElement | undefined
    content: string
    source: string
    showSource: () => void
    focusId: number
    close: () => void
  } = $props()

  let input: HTMLInputElement
  let query = $state(untrack(() => initialQuery))
  let matches = $state.raw<(Range | number)[]>([])
  let index = $state(-1)
  let locateSeq = $state(0)
  let locateInitial = !!untrack(() => initialQuery)
  onMount(() => input.focus())
  $effect(() => {
    if (focusId) input.select()
  })

  // 按段落合并内联文本，使跨加粗、链接和高亮标签的匹配也能定位。
  function find(root: HTMLElement, pattern: RegExp) {
    const ranges: Range[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    let block: Element | null = null
    let nodes: Text[] = []
    function collect() {
      const joined = nodes.map(node => node.data).join('')
      let offset = 0
      let i = 0
      function point(position: number, end: boolean) {
        while (i < nodes.length - 1 && offset + nodes[i].length < position + (end ? 0 : 1)) {
          offset += nodes[i++].length
        }
        return [nodes[i], position - offset] as const
      }
      for (const match of joined.matchAll(pattern)) {
        const range = new Range()
        range.setStart(...point(match.index!, false))
        range.setEnd(...point(match.index! + match[0].length, true))
        ranges.push(range)
      }
      nodes = []
    }
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent || parent.closest('button, .katex-mathml, .diagram, style')) continue
      const next = parent.closest('p, li, pre, h1, h2, h3, h4, h5, h6, div, td, th')
      if (block !== next) collect()
      block = next
      nodes.push(node as Text)
    }
    collect()
    return ranges
  }

  $effect(() => {
    const text = query
    const value = content
    matches = []
    index = -1
    if (!text) return
    const pattern = new RegExp(text.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu')
    if (mode === 'raw') {
      // CodeMirror 将 CRLF 和 CR 都视为一个换行符，位置按 UTF-16 计。
      const doc = value.replace(/\r\n?/g, '\n')
      const offsets: number[] = []
      for (const match of doc.matchAll(pattern)) offsets.push(match.index!)
      matches = offsets
      if (locateInitial && offsets.length) index = 0
      locateInitial = false
      return
    }

    const root = reader
    if (!root) return
    const timer = setTimeout(() => {
      const found = find(root, pattern)
      // 仅跨文件搜索的首次定位可切换模式，例如链接地址只存在于源码中。
      if (!found.length && locateInitial && pattern.test(source)) {
        showSource()
        return
      }
      matches = found
      if (found.length) index = 0
      const all = new Highlight()
      for (const range of found) all.add(range)
      CSS.highlights.set('vekmd-results', all)
    }, 90)
    return () => {
      clearTimeout(timer)
      CSS.highlights.delete('vekmd-results')
    }
  })

  $effect(() => {
    void locateSeq
    const match = matches[index]
    if (typeof match === 'number') {
      editor?.selectRange(match, match + query.length)
      return
    }
    if (!match || !reader) return
    const current = new Highlight(match)
    current.priority = 1
    CSS.highlights.set('vekmd-current', current)
    const rect = match.getBoundingClientRect()
    reader.scrollBy({ top: rect.top - reader.getBoundingClientRect().top - reader.clientHeight / 3 })
    return () => { CSS.highlights.delete('vekmd-current') }
  })

  function step(delta: number) {
    if (!matches.length) return
    if (matches.length === 1 && index === 0) locateSeq++
    else if (index < 0) index = delta > 0 ? 0 : matches.length - 1
    else index = (index + delta + matches.length) % matches.length
  }
</script>

<div class="search">
  <input class="filter-input" placeholder="Find..." aria-label="页内搜索" bind:this={input} bind:value={query}
    oninput={() => locateInitial = false}
    onkeydown={event => { if (!event.isComposing && event.key === 'Enter') step(event.shiftKey ? -1 : 1) }} />
  <span>{index + 1}/{matches.length}</span>
  <button class="icon-btn" title="上一个 (Shift+Enter)" onclick={() => step(-1)}>↑</button>
  <button class="icon-btn" title="下一个 (Enter)" onclick={() => step(1)}>↓</button>
  <button class="icon-btn" title="关闭 (Esc)" onclick={close}>✕</button>
</div>

<style>
  .search {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 4px;
    padding: 3px 14px;
    border-bottom: 1px solid var(--border);
    color: var(--text-secondary);
    font-size: 12px;
  }
  input { max-width: 260px; min-width: 0; }
  span { min-width: 48px; text-align: center; }
</style>
