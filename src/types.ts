export type ThemePref = 'system' | 'light' | 'dark'

export interface Prefs {
  name: string
  theme: ThemePref
  history: boolean
  identity: boolean
}

export interface FileMeta {
  name: string
  path: string
  size: number
  type: string
  kind: 'file' | 'text' | 'link' | string
}

export interface HostSettings {
  password: string
  requireApproval: boolean
  oneTime: boolean
  minutes: number
  max: number
  showVerify: boolean
}

export interface InviteInfo {
  token: string
  code: string
  hostSecret?: string
  expires: number
  hasPassword: boolean
  requireApproval: boolean
  oneTime: boolean
  max: number
}

export interface TransferRowSnapshot {
  index: number
  meta: FileMeta
  state: string
  offset: number
  finished: boolean
  canSkip: boolean
}

export interface TransferSnapshot {
  id: number | null
  sending: boolean
  started: boolean
  ended: boolean
  offered: boolean
  waitingReselect: boolean
  suspended: boolean
  pausedLocal: boolean
  pausedRemote: boolean
  statusText: string
  stateKind: string
  totalBytes: number
  doneBytes: number
  percent: number
  rateBytesPerSec: number
  avgBytesPerSec: number
  etaSeconds: number
  canAutoMemory: boolean
  canSaveFile: boolean
  canSaveDir: boolean
  canLargeFile: boolean
  oversizedUnsupported: boolean
  hasRetryableFailed: boolean
  rows: TransferRowSnapshot[]
  actions: {
    acceptAuto: () => void
    acceptFile: () => void
    acceptDir: () => void
    decline: () => void
    togglePause: () => void
    cancel: () => void
    skip: (idx: number) => void
    retryFailed: () => void
    dismiss: () => void
  }
}

export interface PeerInfo {
  id: string
  name: string
  type: string
  sas?: string
  route?: string
  restarts?: number
  pc?: RTCPeerConnection
  channel?: RTCDataChannel
  transferStarted: boolean
  waitingReselect: boolean
  snapshot: TransferSnapshot | null
}

export interface ApprovalRequest {
  id: string
  name: string
  type: string
}

export interface ReceivedItem {
  id: string
  file: File & { kind?: string; path?: string; release?: () => void }
  url: string
  name: string
  path: string
  size: number
  kind: string
  textContent?: string
  linkHref?: string
  linkHost?: string
  previewTag?: 'img' | 'video' | 'audio' | 'iframe' | null
}

export interface HistoryRecord {
  name: string
  size: number
  direction: string
  status: string
  device: string
  at: number
}

export type ActiveDialog =
  | null
  | { type: 'more' }
  | { type: 'receive'; initialCode?: string }
  | { type: 'scan' }
  | { type: 'editor'; kind: 'text' | 'links'; initialValue?: string }
  | { type: 'advanced' }
  | { type: 'settings' }
  | { type: 'history' }
  | { type: 'help' }
  | { type: 'diagnostics' }
  | { type: 'preview'; item: ReceivedItem }
