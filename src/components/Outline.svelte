<script lang="ts">
  import type { OutlineItem } from '../types'
  let { items, active, visible = true, jump }: {
    items: OutlineItem[]
    active: string
    visible?: boolean
    jump: (id: string) => void
  } = $props()
  let base = $derived(Math.min(4, ...items.map(item => item.level)))
</script>

<aside class="toc" class:hidden={!visible} aria-hidden={!visible}>
  <div class="toc-inner">
    <div class="toc-title">Outline</div>
    {#each items as item (item.id)}
      <button class:active={item.id === active} style:padding-left={8 + (item.level - base) * 10 + 'px'}
        title={item.title} onclick={() => jump(item.id)}>{item.title}</button>
    {/each}
  </div>
</aside>
