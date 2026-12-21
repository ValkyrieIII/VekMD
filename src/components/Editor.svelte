<script lang="ts">
  import { onMount } from 'svelte'
  import type { EditorView } from '@codemirror/view'

  let { value, onChange, onSave }: {
    value: string
    onChange: (next: string) => void
    onSave: () => void
  } = $props()

  let host: HTMLDivElement
  let view: EditorView | undefined
  let loading = $state(true)
  let updatingFromProp = false

  onMount(() => {
    let destroyed = false
    void (async () => {
      const [
        { EditorState },
        { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter },
        { defaultKeymap, history, historyKeymap, indentWithTab },
        { bracketMatching, HighlightStyle, syntaxHighlighting, indentOnInput },
        { closeBrackets, closeBracketsKeymap },
        { markdown },
        { tags }
      ] = await Promise.all([
        import('@codemirror/state'),
        import('@codemirror/view'),
        import('@codemirror/commands'),
        import('@codemirror/language'),
        import('@codemirror/autocomplete'),
        import('@codemirror/lang-markdown'),
        import('@lezer/highlight')
      ])
      if (destroyed) return

      const theme = EditorView.theme({
        '&': {
          height: '100%',
          backgroundColor: 'var(--bg-editor)',
          color: 'var(--text)',
          fontFamily: 'var(--font-mono)',
          fontSize: 'var(--doc-font-size, 14px)'
        },
        '.cm-content': {
          padding: '20px 32px 64px 20px',
          caretColor: 'var(--accent)',
          lineHeight: '1.7'
        },
        '.cm-gutters': {
          backgroundColor: 'var(--bg-editor)',
          color: 'var(--text-muted)',
          border: 'none',
          borderRight: '1px solid var(--border)',
          paddingRight: '6px'
        },
        '.cm-activeLine': {
          backgroundColor: 'var(--bg-hover)'
        },
        '.cm-activeLineGutter': {
          backgroundColor: 'var(--bg-hover)',
          color: 'var(--text-secondary)'
        },
        '.cm-selectionBackground, ::selection': {
          backgroundColor: 'var(--accent-soft) !important'
        },
        '.cm-cursor': {
          borderLeftColor: 'var(--accent)'
        },
        '.cm-matchingBracket': {
          backgroundColor: 'rgba(91, 163, 245, 0.24)',
          outline: '1px solid rgba(91, 163, 245, 0.45)',
          borderRadius: '2px'
        },
        '.cm-scroller': {
          overflow: 'auto',
          fontFamily: 'var(--font-mono)'
        }
      })

      const highlight = HighlightStyle.define([
        { tag: tags.heading, color: '#70a5fa', fontWeight: '600' },
        { tag: tags.strong, fontWeight: '700' },
        { tag: tags.emphasis, fontStyle: 'italic' },
        { tag: tags.link, color: '#70a5fa', textDecoration: 'underline' },
        { tag: tags.url, color: '#8ec0e8' },
        { tag: tags.monospace, color: '#8ec0e8' },
        { tag: tags.quote, color: '#7c828d', fontStyle: 'italic' },
        { tag: tags.keyword, color: '#ff7b72' },
        { tag: tags.string, color: '#98c379' },
        { tag: tags.comment, color: '#636973', fontStyle: 'italic' }
      ])

      const state = EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          history(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          markdown(),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          theme,
          keymap.of([
            { key: 'Mod-s', run: () => { onSave(); return true } },
            indentWithTab,
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap
          ]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !updatingFromProp) {
              onChange(update.state.doc.toString())
            }
          })
        ]
      })

      view = new EditorView({ state, parent: host })
      loading = false
      view.focus()
    })()

    return () => {
      destroyed = true
      view?.destroy()
      view = undefined
    }
  })

  $effect(() => {
    const next = value
    if (!view) return
    const current = view.state.doc.toString()
    if (next !== current) {
      updatingFromProp = true
      view.dispatch({ changes: { from: 0, to: current.length, insert: next } })
      updatingFromProp = false
    }
  })
</script>

<div class="cm-host" bind:this={host}>
  {#if loading}
    <div class="cm-loading">加载编辑器…</div>
  {/if}
</div>
