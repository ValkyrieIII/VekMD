import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkBreaks from 'remark-breaks'
import remarkMath from 'remark-math'
import remarkRehype from 'remark-rehype'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import rehypeKatex from 'rehype-katex'
import rehypeStringify from 'rehype-stringify'
import { visit } from 'unist-util-visit'
import 'katex/dist/katex.min.css'
import hljs from 'highlight.js/lib/common'
import DOMPurify from 'dompurify'
import { slugify } from './links'
import type { Theme } from '../types'

type MdNode = {
  type: string
  value?: string
  depth?: number
  lang?: string | null
  meta?: string | null
  url?: string
  alt?: string
  children?: MdNode[]
  data?: {
    hName?: string
    hProperties?: Record<string, unknown>
  }
  position?: {
    start: { line: number; column: number; offset?: number }
    end: { line: number; column: number; offset?: number }
  }
}

type HastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
  position?: {
    start: { line: number; column: number; offset?: number }
    end: { line: number; column: number; offset?: number }
  }
}

const ALERT_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i
const SAFE_SINGLE_TAG_RE = /^<(?:details(?:\s+open(?:="?(?:open|true)?"?)?)?|\/details|summary|\/summary|br\s*\/?|\/?(?:kbd|sub|sup))\s*>$/i
const SAFE_DETAILS_OPEN_HEAD_RE = /^<details(?:\s+open(?:="?(?:open|true)?"?)?)?\s*>\s*<summary\s*>([\s\S]*?)<\/summary\s*>$/i
const DETAILS_BLOCK_RE = /^<details(?:\s+(open)(?:="?(?:open|true)?"?)?)?\s*>([\s\S]*)<\/details\s*>$/i
const SUMMARY_LEAD_RE = /^\s*<summary\s*>([\s\S]*?)<\/summary\s*>\s*/i
const BLOCK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'ul', 'ol', 'li', 'blockquote', 'pre', 'table', 'hr', 'details', 'div'
])

function getText(node: MdNode | HastNode): string {
  if (typeof node.value === 'string') return node.value
  return (node.children ?? []).map(getText).join('')
}

function remarkAlerts() {
  return (tree: MdNode) => {
    visit(tree, 'blockquote', (node: MdNode) => {
      const first = node.children?.[0]
      if (!first || first.type !== 'paragraph' || !first.children?.length) return
      const lead = first.children[0]
      if (lead.type !== 'text' || typeof lead.value !== 'string') return
      const match = lead.value.match(ALERT_RE)
      if (!match) return
      const type = match[1].toLowerCase()
      const rest = lead.value.slice(match[0].length)
      if (rest) {
        lead.value = rest
      } else {
        first.children.shift()
        if (first.children[0]?.type === 'break') first.children.shift()
      }
      if (!first.children.length) node.children?.shift()
      node.data = {
        ...node.data,
        hProperties: {
          ...node.data?.hProperties,
          className: ['alert', type]
        }
      }
      node.children?.unshift({
        type: 'alertTitle',
        data: { hName: 'div', hProperties: { className: ['alert-title'] } },
        children: [{ type: 'text', value: type.toUpperCase() }]
      })
    })
  }
}

const inlineParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkBreaks)
  .use(remarkMath)

function isInsideDetails(ancestors: MdNode[]): boolean {
  return ancestors.some(a => a.type === 'detailsContainer')
}

function remarkSafeHtml() {
  return (tree: MdNode) => {
    const transform = (node: MdNode, parent?: MdNode, index?: number, ancestors: MdNode[] = []) => {
      if (node.type === 'html' && typeof node.value === 'string' && parent?.children && index !== undefined) {
        const raw = node.value
        const blockMatch = raw.match(DETAILS_BLOCK_RE)
        if (blockMatch && !isInsideDetails(ancestors)) {
          const isOpen = !!blockMatch[1]
          let inner = blockMatch[2]
          let summaryText: string | null = null
          const sumMatch = inner.match(SUMMARY_LEAD_RE)
          if (sumMatch) {
            summaryText = sumMatch[1].trim()
            inner = inner.slice(sumMatch[0].length)
          }
          const detailsChildren: MdNode[] = []
          if (summaryText !== null) {
            const sumParsed = inlineParser.parse(summaryText) as MdNode
            const sumChildren = sumParsed.children?.[0]?.type === 'paragraph'
              ? sumParsed.children[0].children ?? []
              : sumParsed.children ?? []
            detailsChildren.push({
              type: 'detailsSummary',
              data: { hName: 'summary' },
              children: sumChildren
            })
          }
          if (inner.trim()) {
            const parsed = inlineParser.parse(inner) as MdNode
            if (parsed.children) detailsChildren.push(...parsed.children)
          }
          parent.children[index] = {
            type: 'detailsContainer',
            data: {
              hName: 'details',
              hProperties: isOpen ? { open: true } : {}
            },
            position: node.position,
            children: detailsChildren
          }
          return
        }
        const trimmed = raw.trim()
        const headMatch = trimmed.match(SAFE_DETAILS_OPEN_HEAD_RE)
        if (headMatch) {
          const openTag = trimmed.match(/^<details(?:\s+open(?:="?(?:open|true)?"?)?)?\s*>/i)![0]
          const isOpen = /\bopen\b/i.test(openTag)
          const sumEscaped = headMatch[1]
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          node.value = `<details${isOpen ? ' open' : ''}><summary>${sumEscaped}</summary>`
          return
        }
        if (SAFE_SINGLE_TAG_RE.test(trimmed)) {
          const normalized = trimmed.toLowerCase()
          node.value = normalized.startsWith('<br') ? '<br>' : normalized.replace(/\s+/g, '')
          return
        }
        // 非白名单标签（<script>/<iframe>/List<T>/<token> 等）转为纯文本，防止执行或吞掉尖括号。
        parent.children[index] = { type: 'text', value: raw, position: node.position }
        return
      }
      if (!node.children?.length) return
      const nextAncestors = [...ancestors, node]
      for (let i = 0; i < node.children.length; i++) {
        transform(node.children[i], node, i, nextAncestors)
      }
    }
    transform(tree)
  }
}

function rehypeLineMap() {
  return (tree: HastNode) => {
    const walk = (node: HastNode, insideDetails: boolean) => {
      if (node.type === 'element' && node.tagName && BLOCK_TAGS.has(node.tagName)) {
        if (!insideDetails && node.position) {
          node.properties = node.properties ?? {}
          node.properties['data-line'] = String(node.position.start.line)
          node.properties['data-line-end'] = String(node.position.end.line)
        }
        const nextInside = insideDetails || node.tagName === 'details'
        if (node.tagName === 'details') {
          node.children?.forEach(child => walk(child, true))
          return
        }
        node.children?.forEach(child => walk(child, nextInside))
        return
      }
      node.children?.forEach(child => walk(child, insideDetails))
    }
    walk(tree, false)
  }
}

function rehypeSlugAndLinks() {
  return (tree: HastNode) => {
    const seen = new Map<string, number>()
    visit(tree, 'element', (node: HastNode) => {
      node.properties = node.properties ?? {}
      if (node.tagName && /^h[1-6]$/.test(node.tagName)) {
        const base = slugify(getText(node)) || 'section'
        const count = seen.get(base) ?? 0
        seen.set(base, count + 1)
        node.properties.id = count === 0 ? base : `${base}-${count}`
      } else if (node.tagName === 'a') {
        const href = String(node.properties.href ?? '')
        node.properties['data-link'] = href
        node.properties.href = '#'
      } else if (node.tagName === 'img') {
        const src = String(node.properties.src ?? '')
        node.properties['data-source'] = src
        node.properties.loading = 'lazy'
        delete node.properties.src
      }
    })
  }
}

function rehypeCodeBlocks() {
  return (tree: HastNode) => {
    const walk = (node: HastNode) => {
      if (!node.children) return
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i]
        if (child.type !== 'element' || child.tagName !== 'pre') {
          walk(child)
          continue
        }
        const codeNode = child.children?.find(c => c.type === 'element' && c.tagName === 'code')
        if (!codeNode) continue
        const classes = Array.isArray(codeNode.properties?.className)
          ? (codeNode.properties!.className as string[])
          : []
        // 数学块交给 rehype-katex 处理
        if (classes.includes('language-math')) continue
        const langClass = classes.find(c => c.startsWith('language-'))
        const language = langClass ? langClass.slice('language-'.length).toLowerCase() : ''
        const source = getText(codeNode)
        const lineProps: Record<string, unknown> = {}
        if (child.properties?.['data-line']) lineProps['data-line'] = child.properties['data-line']
        if (child.properties?.['data-line-end']) lineProps['data-line-end'] = child.properties['data-line-end']

        if (language === 'mermaid') {
          node.children[i] = {
            type: 'element',
            tagName: 'pre',
            properties: { className: ['diagram'], ...lineProps },
            children: [{ type: 'text', value: source }]
          }
          continue
        }

        const highlighted = language && hljs.getLanguage(language)
          ? hljs.highlight(source, { language, ignoreIllegals: true }).value
          : source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

        node.children[i] = {
          type: 'element',
          tagName: 'div',
          properties: { className: ['code-wrap'], ...lineProps },
          children: [
            {
              type: 'element',
              tagName: 'div',
              properties: { className: ['code-head'] },
              children: [
                {
                  type: 'element',
                  tagName: 'span',
                  properties: {},
                  children: [{ type: 'text', value: language || 'text' }]
                },
                {
                  type: 'element',
                  tagName: 'button',
                  properties: { type: 'button', className: ['copy-btn'] },
                  children: [{ type: 'text', value: 'Copy' }]
                }
              ]
            },
            {
              type: 'element',
              tagName: 'pre',
              properties: {},
              children: [
                {
                  type: 'element',
                  tagName: 'code',
                  properties: {},
                  children: [{ type: 'raw', value: highlighted }]
                }
              ]
            }
          ]
        }
      }
    }
    walk(tree)
  }
}

const sanitizeSchema = {
  ...defaultSchema,
  tagNames: [
    ...(defaultSchema.tagNames ?? []),
    'details', 'summary', 'kbd', 'sub', 'sup', 'br', 'input'
  ],
  attributes: {
    ...defaultSchema.attributes,
    '*': ['className', 'id', 'title'],
    a: ['href', 'title'],
    img: ['src', 'alt', 'title'],
    details: ['open'],
    input: ['type', 'checked', 'disabled']
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ['http', 'https', 'mailto', 'file'],
    src: ['http', 'https', 'file']
  }
}

function remarkPromoteDisplayMath() {
  return (tree: MdNode) => {
    const walk = (node: MdNode) => {
      if (!node.children) return
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i]
        if (child.type === 'paragraph' && child.children?.length === 1) {
          const only = child.children[0]
          if (only.type === 'inlineMath' && typeof only.value === 'string' && only.position?.start.offset !== undefined && only.position?.end.offset !== undefined) {
            const rawLen = only.position.end.offset - only.position.start.offset
            // $$...$$ 或经归一化后的 \[...\] 定界符共占 4 个字符（而单美元 $...$ 仅占 2 个字符）
            if (rawLen >= only.value.length + 4) {
              node.children[i] = {
                type: 'math',
                value: only.value,
                position: child.position,
                data: {
                  hName: 'pre',
                  hChildren: [{
                    type: 'element',
                    tagName: 'code',
                    properties: { className: ['language-math', 'math-display'] },
                    children: [{ type: 'text', value: only.value }]
                  }]
                } as MdNode['data']
              }
              continue
            }
          }
        }
        walk(child)
      }
    }
    walk(tree)
  }
}

const processor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkFriendly)
  .use(remarkBreaks)
  .use(remarkMath)
  .use(remarkPromoteDisplayMath as never)
  .use(remarkAlerts as never)
  .use(remarkSafeHtml as never)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, sanitizeSchema)
  .use(rehypeKatex, { trust: false, throwOnError: false, maxSize: 20 })
  .use(rehypeLineMap as never)
  .use(rehypeSlugAndLinks as never)
  .use(rehypeCodeBlocks as never)
  .use(rehypeStringify, { allowDangerousHtml: true })

// 兼容 \(...\) 与 \[...\] 公式分隔符，跳过围栏代码块、行内代码与已转义反斜杠，且保持源码行数不变以维持 data-line 精度。
function normalizeMathDelimiters(source: string): string {
  const lines = source.split(/\r?\n/)
  let fenceChar = ''
  let fenceLen = 0
  const out = lines.map(line => {
    const trimmed = line.trimStart()
    const fence = trimmed.match(/^(`{3,}|~{3,})/)
    if (fence) {
      if (!fenceChar) {
        fenceChar = fence[1][0]
        fenceLen = fence[1].length
      } else if (fence[1][0] === fenceChar && fence[1].length >= fenceLen && !trimmed.slice(fence[0].length).trim()) {
        fenceChar = ''
        fenceLen = 0
      }
      return line
    }
    if (fenceChar) return line

    // 跳过行内反引号代码 span，仅转换正文区域的 \(...\) 与 \[...\]
    let result = ''
    let i = 0
    while (i < line.length) {
      if (line[i] === '`') {
        let j = i
        while (j < line.length && line[j] === '`') j++
        const tickLen = j - i
        const closeIdx = line.indexOf('`'.repeat(tickLen), j)
        if (closeIdx !== -1) {
          result += line.slice(i, closeIdx + tickLen)
          i = closeIdx + tickLen
          continue
        }
        result += line.slice(i, j)
        i = j
        continue
      }
      if (line[i] === '\\' && line[i + 1] === '\\') {
        result += '\\\\'
        i += 2
        continue
      }
      if (line[i] === '\\' && (line[i + 1] === '(' || line[i + 1] === ')')) {
        result += '$'
        i += 2
        continue
      }
      if (line[i] === '\\' && (line[i + 1] === '[' || line[i + 1] === ']')) {
        result += '$$'
        i += 2
        continue
      }
      result += line[i]
      i++
    }
    return result
  })
  return out.join('\n')
}

export function renderMarkdown(source: string): string {
  return DOMPurify.sanitize(String(processor.processSync(normalizeMathDelimiters(source))), {
    ADD_TAGS: ['eq', 'eqn', 'section', 'annotation', 'details', 'summary', 'kbd'],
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
