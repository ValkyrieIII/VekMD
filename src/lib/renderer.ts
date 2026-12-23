import MarkdownIt from 'markdown-it'
import anchor from 'markdown-it-anchor'
import taskLists from 'markdown-it-task-lists'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import hljs from 'highlight.js/lib/common'
import DOMPurify from 'dompurify'
import { slugify } from './links'
import type { Theme } from '../types'

const md = new MarkdownIt({ html: false, linkify: true, breaks: true })
  .use(taskLists)
  .use(texmath, {
    engine: katex, delimiters: ['dollars', 'brackets'],
    katexOptions: { trust: false, throwOnError: false, maxSize: 20 }
  })
  .use(anchor, { slugify })

// file: 只作为数据保存，交给阅读器处理，禁止 WebView 直接导航。
const validate = md.validateLink
md.validateLink = href => /^file:/i.test(href) || validate(href)
md.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  const token = tokens[index]
  token.attrSet('data-link', token.attrGet('href') ?? '')
  token.attrSet('href', '#')
  return self.renderToken(tokens, index, options)
}
md.renderer.rules.image = (tokens, index) => {
  const token = tokens[index]
  return '<img loading="lazy" data-source="' + escape(token.attrGet('src') ?? '') +
    '" alt="' + escape(token.content) + '">'
}

// 只识别引用首段的标记，正文继续使用原有的 Markdown 解析流程。
md.core.ruler.before('inline', 'alerts', ({ tokens }) => {
  tokens.forEach((token, index) => {
    if (token.type !== 'blockquote_open' || tokens[index + 1]?.type !== 'paragraph_open') return
    const inline = tokens[index + 2]
    const match = inline.content.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i)
    if (!match) return
    const type = match[1].toLowerCase()
    token.attrSet('class', 'alert ' + type)
    inline.content = inline.content.slice(match[0].length)
    token.meta = type
  })
})

// 修复 CommonMark 对中文紧邻括号/标点（如 `**实参（A）**和**形参（B）**`）错配强调定界符的问题。
// 在 inline 阶段修正本实例的 `*` 定界符开闭判定，避免后续错误配对（如把中间的 `**和**` 误判为加粗）。
const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3000-\u303F\uFF00-\uFFEF]/
const PUNCT_RE = /[\p{P}\p{S}]/u
const WS_RE = /\s/
const BaseInlineState = md.inline.State
md.inline.State = class extends BaseInlineState {
  scanDelims(start: number, canSplitWord: boolean) {
    const res = super.scanDelims(start, canSplitWord)
    if (!canSplitWord || this.src.charCodeAt(start) !== 0x2A) return res
    let pos = start
    while (pos < this.posMax && this.src.charCodeAt(pos) === 0x2A) pos++
    const lastChar = start > 0 ? this.src[start - 1] : ' '
    const nextChar = pos < this.posMax ? this.src[pos] : ' '
    const isLastWs = WS_RE.test(lastChar)
    const isNextWs = WS_RE.test(nextChar)
    const isLastCjk = CJK_RE.test(lastChar)
    const isNextCjk = CJK_RE.test(nextChar)
    const isLastPunct = PUNCT_RE.test(lastChar)
    const isNextPunct = PUNCT_RE.test(nextChar)
    if (!res.can_open && !isNextWs && (isLastCjk || (isNextPunct && (isLastCjk || !isLastWs)))) {
      res.can_open = true
    }
    if (!res.can_close && !isLastWs && (isNextCjk || (isLastPunct && (isNextCjk || !isNextWs)))) {
      res.can_close = true
    }
    return res
  }
}

// 仅放行安全且无属性风险的常用标签，保持 html: false 以防 XSS 与尖括号误吞。
const SAFE_DETAILS_OPEN_RE = /^<details(?:\s+open(?:="?(?:open|true)?"?)?)?\s*>/i
const SAFE_DETAILS_CLOSE_RE = /<\/details\s*>/i
const SAFE_SUMMARY_RE = /^<summary\s*>([\s\S]*?)<\/summary\s*>/i
const SAFE_FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const SAFE_INLINE_TAG_RE = /^<(?:br\s*\/?|\/?(?:kbd|sub|sup)\s*)>/i

md.block.ruler.before('fence', 'safe-details', (state, startLine, endLine, silent) => {
  const startPos = state.bMarks[startLine] + state.tShift[startLine]
  const startMax = state.eMarks[startLine]
  const firstLine = state.src.slice(startPos, startMax)
  const openMatch = firstLine.match(SAFE_DETAILS_OPEN_RE)
  if (!openMatch) return false

  let depth = 1
  let closeLine = -1
  let fenceChar = ''
  let fenceLen = 0
  for (let line = startLine + 1; line < endLine; line++) {
    const pos = state.bMarks[line] + state.tShift[line]
    const text = state.src.slice(pos, state.eMarks[line])
    const fence = text.match(SAFE_FENCE_RE)
    if (fence) {
      if (!fenceChar) {
        fenceChar = fence[1][0]
        fenceLen = fence[1].length
      } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !text.slice(fence[0].length).trim()) {
        fenceChar = ''
        fenceLen = 0
      }
      continue
    }
    if (fenceChar) continue
    if (SAFE_DETAILS_OPEN_RE.test(text)) {
      depth++
    } else if (SAFE_DETAILS_CLOSE_RE.test(text)) {
      depth--
      if (depth === 0) {
        closeLine = line
        break
      }
    }
  }
  if (closeLine === -1) return false
  if (silent) return true

  const isOpen = /\bopen\b/i.test(openMatch[0])
  const detailsOpen = state.push('details_open', 'details', 1)
  detailsOpen.block = true
  detailsOpen.map = [startLine, closeLine + 1]
  if (isOpen) detailsOpen.attrSet('open', '')

  let restFirst = firstLine.slice(openMatch[0].length).trimStart()
  let bodyLines: string[] = []
  let summaryText: string | null = null

  const summaryOnFirst = restFirst.match(SAFE_SUMMARY_RE)
  if (summaryOnFirst) {
    summaryText = summaryOnFirst[1].trim()
    restFirst = restFirst.slice(summaryOnFirst[0].length)
  }
  if (restFirst.trim()) bodyLines.push(restFirst)

  for (let line = startLine + 1; line < closeLine; line++) {
    const text = state.src.slice(state.bMarks[line], state.eMarks[line])
    if (summaryText === null && bodyLines.length === 0) {
      if (!text.trim()) continue
      const sumMatch = text.trimStart().match(SAFE_SUMMARY_RE)
      if (sumMatch) {
        summaryText = sumMatch[1].trim()
        const tail = text.trimStart().slice(sumMatch[0].length)
        if (tail.trim()) bodyLines.push(tail)
        continue
      }
    }
    bodyLines.push(text)
  }
  const closeLineText = state.src.slice(state.bMarks[closeLine], state.eMarks[closeLine])
  const closeMatchOnLine = closeLineText.match(SAFE_DETAILS_CLOSE_RE)
  const beforeClose = closeMatchOnLine ? closeLineText.slice(0, closeMatchOnLine.index ?? 0) : ''
  if (beforeClose.trim()) bodyLines.push(beforeClose)

  if (summaryText !== null) {
    state.push('summary_open', 'summary', 1)
    const inline = state.push('inline', '', 0)
    inline.content = summaryText
    inline.children = []
    state.push('summary_close', 'summary', -1)
  }

  const innerSrc = bodyLines.join('\n')
  if (innerSrc.trim()) {
    const innerTokens = state.md.parse(innerSrc, { ...state.env, skipLineMap: true })
    for (const t of innerTokens) {
      // Inner offsets are relative to the fragment, even on the outer core pass.
      t.map = null
      state.tokens.push(t)
    }
  }

  const detailsClose = state.push('details_close', 'details', -1)
  detailsClose.block = true
  state.line = closeLine + 1
  return true
})

md.inline.ruler.before('escape', 'safe-inline-html', (state, silent) => {
  if (state.src.charCodeAt(state.pos) !== 0x3C /* < */) return false
  const match = state.src.slice(state.pos).match(SAFE_INLINE_TAG_RE)
  if (!match) return false
  if (!silent) {
    const raw = match[0].toLowerCase()
    const token = state.push('html_inline', '', 0)
    token.content = raw.startsWith('<br') ? '<br>' : raw.replace(/\s+/g, '')
  }
  state.pos += match[0].length
  return true
})

md.renderer.rules.blockquote_open = (tokens, index, options, _env, self) => {
  const type = tokens[index].meta as string | null
  return self.renderToken(tokens, index, options) +
    (type ? '<div class="alert-title">' + type.toUpperCase() + '</div>' : '')
}

md.core.ruler.push('source-line-map', ({ tokens, env }) => {
  if (env?.skipLineMap) return
  for (const token of tokens) {
    if (!token.block || !token.map || token.nesting < 0 || token.type === 'inline') continue
    // Both endpoints are 1-based and inclusive.
    token.attrSet('data-line', String(token.map[0] + 1))
    token.attrSet('data-line-end', String(token.map[1]))
  }
})

const escape = md.utils.escapeHtml
md.renderer.rules.fence = md.renderer.rules.code_block = (tokens, index, _options, _env, self) => {
  const attrs = self.renderAttrs(tokens[index])
  const { info, content } = tokens[index]
  const language = info.trim().split(/\s+/)[0].toLowerCase()
  if (language === 'mermaid') return '<pre class="diagram"' + attrs + '>' + escape(content) + '</pre>'
  const code = language && hljs.getLanguage(language)
    ? hljs.highlight(content, { language, ignoreIllegals: true }).value
    : escape(content)
  return '<div class="code-wrap"' + attrs + '><div class="code-head"><span>' + escape(info || 'text') +
    '</span><button type="button" class="copy-btn">Copy</button></div><pre><code>' +
    code + '</code></pre></div>'
}

export function renderMarkdown(source: string): string {
  return DOMPurify.sanitize(md.render(source), {
    ADD_TAGS: ['eq', 'eqn', 'section', 'annotation'],
    FORBID_TAGS: ['style', 'form', 'iframe']
  })
}

let diagramId = 0
let elkRegistered = false

const DIAGRAM_FONT = '"Segoe UI Variable Text", "Noto Sans SC", "Microsoft YaHei UI", sans-serif'

function diagramThemeVariables(theme: Theme) {
  if (theme === 'dark') {
    return {
      darkMode: true,
      background: 'transparent',
      fontFamily: DIAGRAM_FONT,
      fontSize: '13px',
      primaryColor: '#2a313c',
      primaryTextColor: '#e2e8f0',
      primaryBorderColor: 'rgba(96, 165, 250, 0.55)',
      secondaryColor: '#252b34',
      secondaryTextColor: '#cbd5e1',
      secondaryBorderColor: 'rgba(148, 163, 184, 0.35)',
      tertiaryColor: '#232830',
      tertiaryTextColor: '#cbd5e1',
      tertiaryBorderColor: 'rgba(148, 163, 184, 0.28)',
      lineColor: '#60a5fa',
      edgeLabelBackground: '#222529',
      clusterBkg: 'rgba(96, 165, 250, 0.055)',
      clusterBorder: 'rgba(96, 165, 250, 0.30)',
      titleColor: '#93c5fd',
      nodeBorder: 'rgba(96, 165, 250, 0.55)'
    }
  }
  return {
    darkMode: false,
    background: 'transparent',
    fontFamily: DIAGRAM_FONT,
    fontSize: '13px',
    primaryColor: '#ffffff',
    primaryTextColor: '#1e2024',
    primaryBorderColor: 'rgba(59, 130, 246, 0.45)',
    secondaryColor: '#f8fafc',
    secondaryTextColor: '#334155',
    secondaryBorderColor: 'rgba(100, 116, 139, 0.30)',
    tertiaryColor: '#f1f5f9',
    tertiaryTextColor: '#1e2024',
    tertiaryBorderColor: 'rgba(100, 116, 139, 0.25)',
    lineColor: '#3b82f6',
    edgeLabelBackground: '#ffffff',
    clusterBkg: 'rgba(59, 130, 246, 0.045)',
    clusterBorder: 'rgba(59, 130, 246, 0.28)',
    titleColor: '#2563eb',
    nodeBorder: 'rgba(59, 130, 246, 0.45)'
  }
}

export async function renderDiagrams(root: HTMLElement, theme: Theme, signal: AbortSignal) {
  const diagrams = root.querySelectorAll<HTMLElement>('.diagram')
  if (!diagrams.length) return
  const [{ default: mermaid }, { default: elkLayouts }] = await Promise.all([
    import('mermaid'),
    import('@mermaid-js/layout-elk')
  ])
  if (signal.aborted) return
  if (!elkRegistered) {
    mermaid.registerLayoutLoaders(elkLayouts)
    elkRegistered = true
  }
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    suppressErrorRendering: true,
    layout: 'elk',
    theme: 'base',
    themeVariables: diagramThemeVariables(theme),
    htmlLabels: false,
    flowchart: {
      curve: 'linear',
      padding: 8,
      nodeSpacing: 22,
      rankSpacing: 26,
      subGraphTitleMargin: { top: 6, bottom: 10 }
    }
  })
  for (const diagram of diagrams) {
    if (signal.aborted) return
    const source = diagram.dataset.code ?? diagram.textContent ?? ''
    diagram.dataset.code = source
    try {
      const { svg } = await mermaid.render('vekmd-chart-' + ++diagramId, source)
      if (signal.aborted) return
      diagram.innerHTML = DOMPurify.sanitize(svg, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject', 'a', 'image'], ADD_ATTR: ['dominant-baseline']
      })
    } catch {
      if (signal.aborted) return
      diagram.textContent = source
      diagram.title = 'Mermaid 渲染失败，已保留源码'
    }
  }
}
