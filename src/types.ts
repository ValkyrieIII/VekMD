export type ViewMode = 'preview' | 'raw'
export type Theme = 'dark' | 'light'

export interface Tab {
  path: string
  name: string
  mode: ViewMode
  scroll: Record<ViewMode, number>
}

export interface DirEntry {
  name: string
  path: string
  isDir: boolean
}

export interface OutlineItem {
  id: string
  title: string
  level: number
}

export type Action = 'file' | 'folder' | 'save' | 'sidebar' | 'outline' | 'theme' | 'search' | 'update' | 'about'
