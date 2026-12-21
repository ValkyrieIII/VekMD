<script lang="ts">
  import { onMount, tick } from 'svelte'

  let { reader, content, focusId, close }: {
    reader: HTMLElement | undefined
    content: string
    focusId: number
    close: () => void
  } = $props()

  let input: HTMLInputElement
  let query = $state('')
  let matches = $state.raw<Range[]>([])
  let index = $state(0)
  onMount(() => input.focus())
  $effect(() => {
    if (focusId) input.select()
  })

  // 按段落合并内联文本，使跨加粗、链接和高亮标签的匹配也能定位。
  function find(root: HTMLElement, text: string) {
    const ranges: Range[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const pattern = new RegExp(text.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu')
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
    const root = reader
    const text = query
    if (!root || !text || !content) {
      matches = []
      return
    }
    const timer = setTimeout(async () => {
      await tick()
      const found = find(root, text)
      matches = found
      index = 0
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
    const range = matches[index]
    if (!range || !reader) return
    const current = new Highlight(range)
    current.priority = 1
    CSS.highlights.set('vekmd-current', current)
    const rect = range.getBoundingClientRect()
    reader.scrollBy({ top: rect.top - reader.getBoundingClientRect().top - reader.clientHeight / 3 })
    return () => { CSS.highlights.delete('vekmd-current') }
  })

  function step(delta: number) {
    if (matches.length) index = (index + delta + matches.length) % matches.length
  }
</script>

<div class="search">
  <input class="filter-input" placeholder="Find..." aria-label="页内搜索" bind:this={input} bind:value={query}
    onkeydown={event => { if (event.key === 'Enter') step(event.shiftKey ? -1 : 1) }} />
  <span>{matches.length ? index + 1 : 0}/{matches.length}</span>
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
