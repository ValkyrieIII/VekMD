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

const md = new MarkdownIt({ html: false, linkify: true })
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

// 修复 CommonMark 对中文紧邻括号/标点（如 `**中间表示 (IR)**把前端`）未闭合强调的边界问题。
// 仅处理 inline 阶段残留的纯 text token，不触碰代码块、行内代码与数学公式 token。
md.core.ruler.after('inline', 'cjk-strong', ({ tokens, Token }) => {
  const re = /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g
  for (const token of tokens) {
    if (token.type !== 'inline' || !token.children) continue
    const next: typeof token.children = []
    for (const child of token.children) {
      if (child.type !== 'text' || !child.content.includes('**')) {
        next.push(child)
        continue
      }
      let last = 0
      re.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = re.exec(child.content)) !== null) {
        if (match.index > last) {
          const before = new Token('text', '', 0)
          before.content = child.content.slice(last, match.index)
          next.push(before)
        }
        next.push(new Token('strong_open', 'strong', 1))
        const inner = new Token('text', '', 0)
        inner.content = match[1]
        next.push(inner)
        next.push(new Token('strong_close', 'strong', -1))
        last = re.lastIndex
      }
      if (last === 0) {
        next.push(child)
      } else if (last < child.content.length) {
        const after = new Token('text', '', 0)
        after.content = child.content.slice(last)
        next.push(after)
      }
    }
    token.children = next
  }
})

md.renderer.rules.blockquote_open = (tokens, index, options, _env, self) => {
  const type = tokens[index].meta as string | null
  return self.renderToken(tokens, index, options) +
    (type ? '<div class="alert-title">' + type.toUpperCase() + '</div>' : '')
}

const escape = md.utils.escapeHtml
md.renderer.rules.fence = md.renderer.rules.code_block = (tokens, index) => {
  const { info, content } = tokens[index]
  const language = info.trim().split(/\s+/)[0].toLowerCase()
  if (language === 'mermaid') return '<pre class="diagram">' + escape(content) + '</pre>'
  const code = language && hljs.getLanguage(language)
    ? hljs.highlight(content, { language, ignoreIllegals: true }).value
    : escape(content)
  return '<div class="code-wrap"><div class="code-head"><span>' + escape(info || 'text') +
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
