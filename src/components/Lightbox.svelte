<script lang="ts">
  let { src, alt = '', close }: {
    src: string
    alt?: string
    close: () => void
  } = $props()

  let scale = $state(1)
  let x = $state(0)
  let y = $state(0)
  let dragging = false
  let startX = 0
  let startY = 0

  function onWheel(event: WheelEvent) {
    event.preventDefault()
    const next = scale * (event.deltaY < 0 ? 1.12 : 0.9)
    scale = Math.min(6, Math.max(0.25, next))
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0) return
    dragging = true
    startX = event.clientX - x
    startY = event.clientY - y
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  }

  function onPointerMove(event: PointerEvent) {
    if (!dragging) return
    x = event.clientX - startX
    y = event.clientY - startY
  }

  function onPointerUp() {
    dragging = false
  }

  function reset() {
    scale = 1
    x = 0
    y = 0
  }
</script>

<svelte:window onkeydown={event => { if (event.key === 'Escape') close() }} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="lb-backdrop"
  onwheel={onWheel}
  onpointerdown={event => { if (event.target === event.currentTarget) close() }}
>
  <div class="lb-tools">
    <span>{Math.round(scale * 100)}%</span>
    <button onclick={reset}>重置</button>
    <button onclick={close} title="关闭 (Esc)">✕</button>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <img
    class="lb-img"
    {src}
    {alt}
    style:transform={`translate(${x}px, ${y}px) scale(${scale})`}
    ondblclick={reset}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    draggable="false"
  />
</div>
