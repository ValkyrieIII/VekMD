function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    // 保留文件名中原本就存在的 %，不让单条坏链接中断阅读。
    return value
  }
}

export function splitLink(href: string) {
  const hash = href.indexOf('#')
  const target = hash < 0 ? href : href.slice(0, hash)
  const fragment = hash < 0 ? '' : decode(href.slice(hash + 1))
  let path = decode(target.split('?')[0]).replaceAll('\\', '/')
  path = path.replace(/^file:(?:\/\/localhost(?=\/)|\/\/(?=\/|[a-z]:))?/i, '')
    .replace(/^\/+(?=[a-z]:\/)/i, '')
  return { path, fragment }
}

export function isMarkdown(path: string): boolean {
  return /\.(?:md|markdown|mdown|mkd)$/i.test(path)
}

export function isLocal(path: string): boolean {
  // 不自动访问远程共享或执行自定义协议。
  return !/^[/\\]{2}/.test(path) &&
    (/^[a-z]:[/\\]/i.test(path) || !/^[a-z][\w+.-]*:/i.test(path))
}

export function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

export function dirname(path: string): string {
  if (/^(?:[a-z]:)?[\\/]+$/i.test(path)) return path
  path = path.replace(/[\\/]+$/, '')
  const end = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (end < 0) return '.'
  return path.slice(0, end === 0 || (end === 2 && path[1] === ':') ? end + 1 : end)
}

export function pathKey(path: string): string {
  return path.replaceAll('\\', '/').toLowerCase()
}

export function slugify(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '').replace(/\s+/g, '-') || 'section'
}
