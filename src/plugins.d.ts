declare module 'markdown-it-task-lists' {
  const tasks: import('markdown-it').PluginSimple
  export default tasks
}

declare module 'markdown-it-texmath' {
  const texmath: import('markdown-it').PluginWithOptions<{
    engine: typeof import('katex').default
    delimiters: string | string[]
    katexOptions: import('katex').KatexOptions
  }>
  export default texmath
}
