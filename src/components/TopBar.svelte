<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { isTauri } from '@tauri-apps/api/core'
  import { getCurrentWindow } from '@tauri-apps/api/window'
  import { pathKey } from '../lib/links'
  import type { DownloadProgress } from '../lib/updater'
  import type { Action, Tab } from '../types'

  let { tabs, active, dirtyPaths = [], sidebar, updateReady = null, updateProgress = null, installingUpdate = false, dispatch, select, close, onUpdate }: {
    tabs: Tab[]
    active: string
    dirtyPaths?: string[]
    sidebar: boolean
    updateReady?: { version: string; body?: string } | null
    updateProgress?: DownloadProgress | null
    installingUpdate?: boolean
    dispatch: (action: Action) => void
    select: (tab: Tab) => void
    close: (tab: Tab) => void
    onUpdate?: () => void
  } = $props()

  const formatMB = (bytes: number) => (bytes / 1048576).toFixed(1)

  const win = isTauri() ? getCurrentWindow() : null
  let maximized = $state(false)
  let menu = $state(false)
  let anchor: HTMLDivElement
  let strip: HTMLDivElement

  onMount(() => {
    if (!win) return
    const update = async () => { maximized = await win.isMaximized() }
    void update()
    const off = win.onResized(update)
    return () => { void off.then(unlisten => unlisten()) }
  })

  $effect(() => {
    if (active) void tick().then(() => strip?.querySelector('.active')?.scrollIntoView({ inline: 'nearest' }))
  })

  function run(action: Action) {
    menu = false
    dispatch(action)
  }
</script>

<svelte:window
  onpointerdown={event => { if (!anchor.contains(event.target as Node)) menu = false }}
  onkeydown={event => { if (event.key === 'Escape') menu = false }}
  onblur={() => menu = false}
/>

<header class="topbar" data-tauri-drag-region>
  <div class="top-left" class:compact={!sidebar} data-tauri-drag-region>
    <div class="menu-anchor" class:open={menu} bind:this={anchor}>
      <button class="icon-btn brand-btn" class:active={menu} title="VekMD 菜单" aria-expanded={menu} onclick={() => menu = !menu}>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
          <path d="M4 19L12 4L20 19L16 19L12 11.5L8 19H4Z" fill="currentColor" />
        </svg>
      </button>
      <div class="menu-dropdown">
        <div class="menu-group-label">文件</div>
        <button onclick={() => run('file')}>打开文件… <span class="kbd">Ctrl+O</span></button>
        <button onclick={() => run('folder')}>打开文件夹… <span class="kbd">Ctrl+K</span></button>
        <button disabled={!active} onclick={() => run('save')}>保存 <span class="kbd">Ctrl+S</span></button>
        <div class="menu-sep"></div>
        <div class="menu-group-label">视图</div>
        <button onclick={() => run('sidebar')}>切换文件树 <span class="kbd">Ctrl+B</span></button>
        <button onclick={() => run('outline')}>切换本页大纲 <span class="kbd">Ctrl+Shift+O</span></button>
        <button onclick={() => run('theme')}>切换明暗主题 <span class="kbd">Ctrl+T</span></button>
        <div class="menu-sep"></div>
        <button onclick={() => run('update')}>检查更新</button>
        <button onclick={() => run('about')}>关于 VekMD</button>
      </div>
    </div>
    <button class="icon-btn" class:active={sidebar} title="显示/隐藏侧栏 (Ctrl+B)" onclick={() => run('sidebar')}>
      <svg class="icon" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
    </button>
    <button class="icon-btn" title="搜索文档 (Ctrl+F)" onclick={() => run('search')}>
      <svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>
    </button>
  </div>

  <div class="tab-strip" bind:this={strip} data-tauri-drag-region
    onwheel={event => { if (!event.deltaX) strip.scrollLeft += event.deltaY }}>
    {#each tabs as tab (tab.path)}
      <div class="tab" class:active={tab.path === active}>
        <button class="tab-name" title={tab.path} onclick={() => select(tab)}
          onauxclick={event => { if (event.button === 1) { event.preventDefault(); close(tab) } }}>
          <span class="tab-glyph">MD</span> {tab.name}
          {#if dirtyPaths.includes(pathKey(tab.path))}<span class="dirty-dot" title="未保存">●</span>{/if}
        </button>
        <button class="tab-x" title={'关闭 ' + tab.name} onclick={() => close(tab)}>✕</button>
      </div>
    {/each}
  </div>
  {#if updateReady}
    <button
      class="update-pill"
      disabled={installingUpdate}
      title={updateReady.body
        ? `VekMD v${updateReady.version} 已就绪，点击重启更新\n${updateReady.body}`
        : `VekMD v${updateReady.version} 已就绪，点击重启更新`}
      onclick={() => onUpdate?.()}
    >{installingUpdate ? '正在更新…' : '重启以更新 →'}</button>
  {:else if updateProgress}
    <div
      class="update-progress"
      role="status"
      aria-live="polite"
      title={updateProgress.total
        ? `正在后台下载 VekMD v${updateProgress.version}（${formatMB(updateProgress.downloaded)} / ${formatMB(updateProgress.total)} MB）`
        : `正在后台下载 VekMD v${updateProgress.version}…`}
    >
      <span class="update-progress-text">
        {updateProgress.percent !== undefined ? `下载更新 ${updateProgress.percent}%` : '正在下载更新…'}
      </span>
      <span class="update-progress-track" aria-hidden="true">
        <span
          class="update-progress-fill"
          class:indeterminate={updateProgress.percent === undefined}
          style:transform={updateProgress.percent !== undefined ? `scaleX(${updateProgress.percent / 100})` : undefined}
        ></span>
      </span>
    </div>
  {/if}
  <div class="win-controls">
    <button class="win-btn" title="最小化" aria-label="最小化" onclick={() => win?.minimize()}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1">
        <line x1="0" y1="5" x2="10" y2="5" />
      </svg>
    </button>
    <button class="win-btn" title={maximized ? '还原' : '最大化'} aria-label={maximized ? '还原' : '最大化'} onclick={() => win?.toggleMaximize()}>
      {#if maximized}
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1">
          <rect x="0.5" y="2.5" width="7" height="7" />
          <path d="M2.5 2.5V0.5H9.5V7.5H7.5" />
        </svg>
      {:else}
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1">
          <rect x="0.5" y="0.5" width="9" height="9" />
        </svg>
      {/if}
    </button>
    <button class="win-btn close" title="关闭" aria-label="关闭" onclick={() => win?.close()}>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.1">
        <line x1="0.5" y1="0.5" x2="9.5" y2="9.5" />
        <line x1="9.5" y1="0.5" x2="0.5" y2="9.5" />
      </svg>
    </button>
  </div>
</header>
