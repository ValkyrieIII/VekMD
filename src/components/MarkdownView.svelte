<script lang="ts">
  import { untrack } from 'svelte'
  import { convertFileSrc, invoke } from '@tauri-apps/api/core'
  import { openUrl } from '@tauri-apps/plugin-opener'
  import { renderMarkdown, renderDiagrams } from '../lib/renderer'
  import { dirname, isMarkdown, isLocal, splitLink, slugify } from '../lib/links'
  import type { Tab, Theme, OutlineItem, ViewMode } from '../types'
  import Outline from './Outline.svelte'
  import SearchBar from './SearchBar.svelte'
  import Editor from './Editor.svelte'

  let { tab, source, theme, outline, search, changeMode, closeSearch, open, report, remember, onImage, onEdit, onSave }: {
    tab: Tab
    source: string
    theme: Theme
    outline: boolean
    search: { initialQuery: string; focusId: number } | undefined
    changeMode: (mode: ViewMode) => void
    closeSearch: () => void
    open: (path: string, fragment?: string) => void
    report: (message: string) => void
    remember: (offset: number) => void
    onImage?: (src: string, alt: string) => void
    onEdit?: (next: string) => void
    onSave?: () => void
  } = $props()

  let reader = $state<HTMLDivElement>()
  let editor = $state<Editor>()
  const htmlCache = new Map<string, { source: string; html: string }>()
  function getRendered(src: string): string {
    const key = tab.path
    const hit = htmlCache.get(key)
    if (hit && hit.source === src) return hit.html
    const html = renderMarkdown(src)
    htmlCache.delete(key)
    htmlCache.set(key, { source: src, html })
    if (htmlCache.size > 12) {
      const oldest = htmlCache.keys().next().value
      if (oldest !== undefined) htmlCache.delete(oldest)
    }
    return html
  }
  let preview = $derived(tab.mode === 'preview')
  let content = $derived(preview ? getRendered(source) : source)
  let headings = $state.raw<OutlineItem[]>([])
  let selected = $state('')
  let headingNodes: HTMLElement[] = []
  let frame: number | undefined
  let jumpTimer: ReturnType<typeof setTimeout> | undefined

  let pendingScroll = $state.raw<{ path: string; line: number; ratio: number }>()

  // A cached tab can replace the document while CodeMirror is still loading.
  $effect.pre(() => {
    if (pendingScroll && (pendingScroll.path !== tab.path || preview || search)) {
      pendingScroll = undefined
    }
  })

  function getReadingPosition(): { line: number; ratio: number } | undefined {
    if (!preview || !reader) return
    if (reader.scrollTop <= 2) return { line: 1, ratio: 0 }

    const maxScroll = reader.scrollHeight - reader.clientHeight
    const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, reader.scrollTop / maxScroll)) : 0
    const anchorY = reader.getBoundingClientRect().top + 16
    let line = 0
    for (const block of reader.querySelectorAll<HTMLElement>('article.md [data-line]')) {
      const start = Number(block.dataset.line)
      if (!(start > 0) || block.closest('.heading-folded-content') ||
          block.parentElement?.closest('details:not([open])')) continue
      const rect = block.getBoundingClientRect()
      if (!rect.height || rect.bottom < anchorY || getComputedStyle(block).visibility === 'hidden') continue
      if (rect.top > anchorY) return { line: line || start, ratio }

      // Later matching descendants give a tighter range than their container.
      const end = block.matches('details:not([open])') ? start : Number(block.dataset.lineEnd)
      const progress = (anchorY - rect.top) / rect.height
      line = end > start ? start + Math.round(progress * (end - start)) : start
    }
    return { line, ratio }
  }

  export function prepareModeSwitch(mode: ViewMode) {
    const position = mode === 'raw' && preview && !search ? getReadingPosition() : undefined
    pendingScroll = position && { path: tab.path, ...position }
  }

  function showSource() {
    pendingScroll = undefined
    changeMode('raw')
  }

  function finishJump() {
    if (jumpTimer === undefined) return
    clearTimeout(jumpTimer)
    jumpTimer = undefined
    scheduleOutline()
  }

  // 每次滚动都续期，兼容没有 scrollend 或跳转位置未变化的情况。
  function deferSync() {
    clearTimeout(jumpTimer)
    jumpTimer = setTimeout(finishJump, 180)
  }

  function scheduleOutline() {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      const root = reader
      if (!root || jumpTimer !== undefined) return
      const bottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 8
      const top = root.getBoundingClientRect().top + 32
      let active = ''
      for (const heading of headingNodes) {
        const rect = heading.getBoundingClientRect()
        if (!rect.height || heading.classList.contains('heading-folded-content')) continue
        if (!bottom && rect.top > top && active) break
        active = heading.id
      }
      selected = active
    })
  }

  const resolve = (baseDir: string, target: string) =>
    invoke<string>('resolve_local_path', { baseDir, target })

  function loadImage(image: HTMLImageElement, base: string) {
    const href = image.dataset.source ?? ''
    if (/^https:\/\//i.test(href)) {
      image.referrerPolicy = 'no-referrer'
      image.src = href
      return
    }
    const { path } = splitLink(href)
    if (!isLocal(path) || !/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(path)) return
    void resolve(base, path).then(file => {
      if (image.isConnected) image.src = convertFileSrc(file)
    }).catch(() => { image.title = '无法读取 ' + path })
  }

  $effect(() => {
    const root = reader
    const path = tab.path
    const mode = tab.mode
    if (!root) return
    // 仅在预览内容变化时收集节点，滚动时复用。
    headingNodes = content && mode === 'preview'
      ? Array.from(root.querySelectorAll<HTMLElement>('article :is(h1,h2,h3,h4)[id]')) : []
    headings = headingNodes.map(h => ({
      id: h.id, title: h.textContent ?? '', level: Number(h.tagName[1])
    }))
    const events = new AbortController()
    const options = { signal: events.signal, passive: true }
    root.addEventListener('wheel', finishJump, options)
    root.addEventListener('pointerdown', finishJump, options)
    root.addEventListener('scrollend', finishJump, options)
    root.addEventListener('scroll', () => {
      remember(root.scrollTop)
      if (jumpTimer !== undefined) deferSync()
      else scheduleOutline()
    }, options)
    selected = headingNodes[0]?.id ?? ''
    root.querySelectorAll<HTMLImageElement>('img[data-source]').forEach(img => loadImage(img, dirname(path)))
    root.scrollTop = untrack(() => tab.scroll[mode])
    scheduleOutline()
    return () => {
      events.abort()
      clearTimeout(jumpTimer)
      jumpTimer = undefined
      if (frame !== undefined) cancelAnimationFrame(frame)
      frame = undefined
      headingNodes = []
    }
  })

  $effect(() => {
    if (!reader || !preview || !content) return
    const controller = new AbortController()
    void renderDiagrams(reader, theme, controller.signal).catch(error => report(String(error)))
    return () => controller.abort()
  })

  export function jump(fragment: string) {
    if (!reader) return
    const id = slugify(fragment)
    const targets = Array.from(reader.querySelectorAll<HTMLElement>('article :is(h1,h2,h3,h4,h5,h6)[id]'))
    const target = targets.find(h => h.id === fragment) ?? targets.find(h => h.id === id)
    if (!target) return report('未找到标题 #' + fragment)
    deferSync()
    selected = target.id
    target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    target.classList.remove('anchor-flash')
    void target.offsetWidth
    target.classList.add('anchor-flash')
  }

  async function follow(href: string) {
    if (/^(https?:\/\/|mailto:)/i.test(href)) return openUrl(href)
    const { path, fragment } = splitLink(href)
    if (!path) {
      if (fragment) jump(fragment)
      else reader?.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    if (!isLocal(path) || !isMarkdown(path)) return report('仅支持 Markdown 本地链接')
    const current = tab.path
    const target = await resolve(dirname(current), path)
    if (tab.path === current && reader?.isConnected) open(target, fragment)
  }

  function toggleHeadingFold(heading: HTMLElement) {
    const level = Number(heading.tagName[1])
    const collapsing = !heading.classList.contains('is-folded')
    heading.classList.toggle('is-folded', collapsing)
    let sibling = heading.nextElementSibling as HTMLElement | null
    while (sibling) {
      if (/^H[1-6]$/.test(sibling.tagName) && Number(sibling.tagName[1]) <= level) break
      if (collapsing) {
        sibling.dataset.foldedBy = String(Math.min(Number(sibling.dataset.foldedBy || 99), level))
        sibling.classList.add('heading-folded-content')
      } else {
        const owner = Number(sibling.dataset.foldedBy || 99)
        if (owner >= level) {
          delete sibling.dataset.foldedBy
          sibling.classList.remove('heading-folded-content')
        }
      }
      sibling = sibling.nextElementSibling as HTMLElement | null
    }
  }

  async function handleClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return
    const button = event.target.closest<HTMLButtonElement>('.copy-btn')
    const link = event.target.closest<HTMLAnchorElement>('a[data-link]')
    const img = event.target.closest<HTMLImageElement>('article.md img')
    const svg = event.target.closest<SVGSVGElement>('article.md .diagram svg')
    const heading = event.target.closest<HTMLElement>('article.md :is(h2,h3)')
    try {
      if (button) {
        const code = button.closest('.code-wrap')?.querySelector('code')
        if (!code) return
        await navigator.clipboard.writeText(code.textContent ?? '')
        button.textContent = 'Copied'
        setTimeout(() => { button.textContent = 'Copy' }, 1100)
      } else if (link) {
        event.preventDefault()
        await follow(link.dataset.link ?? '')
      } else if (img && img.src && onImage) {
        onImage(img.src, img.alt)
      } else if (svg && onImage) {
        const serialized = new XMLSerializer().serializeToString(svg)
        onImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized), 'Mermaid 图表')
      } else if (heading) {
        toggleHeadingFold(heading)
        finishJump()
        scheduleOutline()
      }
    } catch (error) {
      report(String(error))
    }
  }

  $effect(() => {
    const root = reader
    root?.addEventListener('click', handleClick)
    return () => root?.removeEventListener('click', handleClick)
  })
</script>

{#if search}
  {#key search}
    <SearchBar {reader} {content} {source} mode={tab.mode} {editor} {showSource}
      initialQuery={search.initialQuery} focusId={search.focusId} close={closeSearch} />
  {/key}
{/if}
<div class="reader-split">
  {#if preview}
    <div class="reader-scroll" bind:this={reader}>
      {#key tab.path}
        <article class="md doc-enter">{@html content}</article>
      {/key}
    </div>
  {:else}
    <div class="editor-wrap doc-enter">
      <Editor bind:this={editor} value={source} autoFocus={!search} bind:initialScroll={pendingScroll}
        onChange={next => onEdit?.(next)} onSave={() => onSave?.()} />
    </div>
  {/if}
  <Outline items={headings} active={selected} visible={outline && preview} {jump} />
</div>
