import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@astryxdesign/core/Toast'
import { connect } from '../network.js'
import { setup } from '../transfer.js'
import { authenticate } from '../identity.js'
import type {
  ActiveDialog,
  ApprovalRequest,
  FileMeta,
  HistoryRecord,
  HostSettings,
  InviteInfo,
  PeerInfo,
  Prefs,
  ReceivedItem,
  ThemePref,
  TransferSnapshot
} from './types'

const HOST_SESSION_KEY = 'beam:host-session'
const guestSessionKey = (token: string) => 'beam:guest:' + token

const readLocal = <T,>(k: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem('beam:' + k)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const saveLocal = (k: string, v: unknown) => {
  try { localStorage.setItem('beam:' + k, JSON.stringify(v)) } catch {}
}

const ssRead = <T,>(k: string, fallback: T): T => {
  try {
    const raw = sessionStorage.getItem(k)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

const ssSave = (k: string, v: unknown) => {
  try { sessionStorage.setItem(k, JSON.stringify(v)) } catch {}
}

const ssDel = (k: string) => {
  try { sessionStorage.removeItem(k) } catch {}
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1048576).toFixed(2)} MiB`

const deviceType = /iPad|Tablet/i.test(navigator.userAgent)
  ? 'Tablet'
  : /Android|iPhone/i.test(navigator.userAgent)
    ? RegExp.lastMatch
    : 'Computer'

export type TaggedFile = File & { path?: string; kind?: string; _inlineText?: string }

function toMeta(f: TaggedFile): FileMeta {
  return {
    name: f.name,
    path: f.path || f.webkitRelativePath || f.name,
    size: f.size,
    type: f.type || '',
    kind: f.kind || 'file'
  }
}

function buildInlinePayloads(files: TaggedFile[]) {
  const map: Record<number, { text: string; name: string; kind: string; type: string }> = {}
  files.forEach((f, idx) => {
    if ((f.kind === 'text' || f.kind === 'link') && f._inlineText !== undefined && f.size <= 65536) {
      map[idx] = { text: f._inlineText, name: f.name, kind: f.kind, type: f.type || 'text/plain' }
    }
  })
  return map
}

async function walkEntry(entry: FileSystemEntry, out: TaggedFile[]): Promise<void> {
  if (out.length >= 100) return
  if (entry.isFile) {
    const f = await new Promise<TaggedFile>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))
    f.path = entry.fullPath.slice(1)
    out.push(f)
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    while (out.length < 100) {
      const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no))
      if (!batch.length) break
      for (const child of batch) await walkEntry(child, out)
    }
  }
}

export function useBeamSession() {
  const showToast = useToast()

  const [prefs, setPrefsState] = useState<Prefs>(() =>
    readLocal<Prefs>('settings', {
      name: 'Device ' + crypto.getRandomValues(new Uint16Array(1))[0],
      theme: 'system',
      history: false,
      identity: false
    })
  )
  const [role, setRole] = useState<'idle' | 'host' | 'guest'>('idle')
  const [mode, setMode] = useState<'send' | 'drop'>('send')
  const [statusText, setStatusText] = useState('Ready')
  const [statusTone, setStatusTone] = useState<'neutral' | 'connected' | 'warn' | 'error'>('neutral')
  const [isDragging, setIsDragging] = useState(false)

  const [selectedFiles, setSelectedFiles] = useState<TaggedFile[]>([])
  const [restoredMetas, setRestoredMetas] = useState<FileMeta[]>([])
  const [needsReselect, setNeedsReselect] = useState(false)

  const [invite, setInvite] = useState<InviteInfo | null>(null)
  const [hostSettings, setHostSettings] = useState<HostSettings>({
    password: '',
    requireApproval: false,
    oneTime: false,
    minutes: 15,
    max: 8,
    showVerify: false
  })
  const [linkRevoked, setLinkRevoked] = useState(false)
  const [approvalRequests, setApprovalRequests] = useState<ApprovalRequest[]>([])
  const [hostPeers, setHostPeers] = useState<PeerInfo[]>([])

  const [receiveToken, setReceiveToken] = useState<string | null>(null)
  const [guestHostOnline, setGuestHostOnline] = useState(true)
  const [passwordRequired, setPasswordRequired] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [guestSnapshot, setGuestSnapshot] = useState<TransferSnapshot | null>(null)
  const [guestSas, setGuestSas] = useState<string>('')
  const [receivedItems, setReceivedItems] = useState<ReceivedItem[]>([])

  const [reconnectFailed, setReconnectFailed] = useState(false)
  const [fatalError, setFatalError] = useState<string | null>(null)
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null)
  const [wakeLocked, setWakeLocked] = useState(false)

  const unsupported = !window.RTCPeerConnection || !isSecureContext

  // Mutable refs for event handlers so WebSocket/WebRTC callbacks always read latest state
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs
  const roleRef = useRef(role)
  roleRef.current = role
  const modeRef = useRef(mode)
  modeRef.current = mode
  const selectedRef = useRef(selectedFiles)
  selectedRef.current = selectedFiles
  const restoredMetasRef = useRef(restoredMetas)
  restoredMetasRef.current = restoredMetas
  const restoredInlineRef = useRef<TaggedFile[]>([])
  const inlinePayloadsRef = useRef<Record<number, { text: string; name: string; kind: string; type: string }>>({})
  const needsReselectRef = useRef(needsReselect)
  needsReselectRef.current = needsReselect
  const inviteRef = useRef(invite)
  inviteRef.current = invite
  const hostSettingsRef = useRef(hostSettings)
  hostSettingsRef.current = hostSettings
  const receiveTokenRef = useRef(receiveToken)
  receiveTokenRef.current = receiveToken
  const guestHostOnlineRef = useRef(guestHostOnline)
  guestHostOnlineRef.current = guestHostOnline

  const sessionRef = useRef<ReturnType<typeof connect> | null>(null)
  const hostEnginesRef = useRef<Map<string, { peer: PeerInfo; engine: ReturnType<typeof setup> }>>(new Map())
  const guestEngineRef = useRef<ReturnType<typeof setup> | null>(null)
  const guestPeerRef = useRef<PeerInfo | null>(null)
  const autoDownloadQueueRef = useRef<Promise<void>>(Promise.resolve())
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)
  const receivedItemsRef = useRef<ReceivedItem[]>([])
  receivedItemsRef.current = receivedItems

  const inform = useCallback((msg: string, isError = false) => {
    showToast({ body: msg, type: isError ? 'error' : 'info' })
  }, [showToast])

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefsState(prev => {
      const next = { ...prev, ...patch }
      saveLocal('settings', next)
      return next
    })
  }, [])

  const recordHistory = useCallback((h: { name: string; size: number; direction: string; status: string }, deviceName: string) => {
    if (!prefsRef.current.history) return
    const next: HistoryRecord[] = [{ ...h, device: deviceName, at: Date.now() }, ...readLocal<HistoryRecord[]>('history', [])].slice(0, 150)
    saveLocal('history', next)
  }, [])

  const persistHostSession = useCallback((inv = inviteRef.current, files = selectedRef.current, metas = restoredMetasRef.current, hs = hostSettingsRef.current, m = modeRef.current) => {
    if (roleRef.current !== 'host' || !inv?.token || !inv?.hostSecret) return
    const outMetas = files.length ? files.map(toMeta) : metas
    ssSave(HOST_SESSION_KEY, {
      token: inv.token,
      code: inv.code,
      hostSecret: inv.hostSecret,
      expires: inv.expires,
      mode: m,
      hasPassword: !!inv.hasPassword,
      requireApproval: !!hs.requireApproval,
      oneTime: !!hs.oneTime,
      minutes: hs.minutes,
      max: hs.max,
      showVerify: !!hs.showVerify,
      files: outMetas,
      inlinePayloads: files.length ? buildInlinePayloads(files) : inlinePayloadsRef.current
    })
  }, [])

  const triggerDownload = useCallback((url: string, filename: string) => {
    autoDownloadQueueRef.current = autoDownloadQueueRef.current.then(() => new Promise<void>(resolve => {
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      a.style.display = 'none'
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(resolve, 160)
    }))
  }, [])

  const handleReceivedFile = useCallback((file: File & { kind?: string; path?: string; release?: () => void }, meta?: { restored?: boolean }) => {
    if (receivedItemsRef.current.length >= 200) {
      throw Error('Dismiss older files before receiving more.')
    }
    const url = URL.createObjectURL(file)
    if (!meta?.restored && (file.kind || 'file') === 'file') {
      triggerDownload(url, file.name)
    }

    const ext = file.name.split('.').pop()?.toLowerCase() || ''
    const kind = file.kind || 'file'
    const isTextLike = file.size <= 1048576 && (['text', 'link'].includes(kind) || ['txt', 'json', 'md', 'csv'].includes(ext))
    const previewTag: ReceivedItem['previewTag'] = !isTextLike
      ? (['png', 'gif', 'jpg', 'jpeg', 'webp', 'avif'].includes(ext)
          ? 'img'
          : ['mp4', 'webm', 'mov'].includes(ext)
            ? 'video'
            : ['ogg', 'mp3', 'wav', 'm4a'].includes(ext)
              ? 'audio'
              : ext === 'pdf'
                ? 'iframe'
                : null)
      : null

    const item: ReceivedItem = {
      id: crypto.randomUUID(),
      file,
      url,
      name: file.name,
      path: file.path || file.name,
      size: file.size,
      kind,
      previewTag
    }

    setReceivedItems(prev => [item, ...prev])

    if (isTextLike) {
      file.text().then(t => {
        let linkHref: string | undefined
        let linkHost: string | undefined
        if (kind === 'link') {
          try {
            const u = new URL(t)
            if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password) {
              linkHref = u.href
              linkHost = u.host
            }
          } catch {}
        }
        setReceivedItems(prev => prev.map(x => x.id === item.id ? { ...x, textContent: t, linkHref, linkHost } : x))
      }).catch(() => {})
    }
  }, [triggerDownload])

  const dismissReceivedItem = useCallback((id: string) => {
    setReceivedItems(prev => {
      const target = prev.find(x => x.id === id)
      if (target) {
        URL.revokeObjectURL(target.url)
        target.file.release?.()
      }
      return prev.filter(x => x.id !== id)
    })
  }, [])

  const saveAllAsZip = useCallback(async () => {
    const list = receivedItemsRef.current
    if (!list.length) return
    if (list.reduce((n, f) => n + f.size, 0) > 16 * 1048576) {
      return inform('ZIP export is limited to 16 MiB. Save files individually.', true)
    }
    const entries: Record<string, Uint8Array> = Object.create(null)
    for (const item of list) {
      if (Object.hasOwn(entries, item.path) || item.path.split('/').some(p => ['__proto__', 'constructor', 'prototype'].includes(p))) {
        return inform('Save duplicate or reserved paths individually.', true)
      }
      entries[item.path] = new Uint8Array(await item.file.arrayBuffer())
    }
    const href = URL.createObjectURL(new Blob([new Uint8Array(BeamLib.zipSync(entries, { level: 0 }))]))
    triggerDownload(href, 'Beam.zip')
    setTimeout(() => URL.revokeObjectURL(href), 60000)
  }, [inform, triggerDownload])

  const syncHostPeersList = useCallback(() => {
    setHostPeers([...hostEnginesRef.current.values()].map(x => ({ ...x.peer })))
  }, [])

  const clearAllReceived = useCallback(() => {
    setReceivedItems(prev => {
      for (const item of prev) {
        URL.revokeObjectURL(item.url)
        item.file.release?.()
      }
      return []
    })
  }, [])

  const onSessionEvent = useCallback((kind: string, p: any = {}) => {
    if (kind === 'invite') {
      const nextInv: InviteInfo = {
        token: p.token,
        code: p.code,
        hostSecret: p.hostSecret,
        expires: p.expires,
        hasPassword: !!p.hasPassword,
        requireApproval: !!p.requireApproval,
        oneTime: !!p.oneTime,
        max: p.max || 8
      }
      inviteRef.current = nextInv
      setInvite(nextInv)
      setStatusText('Waiting for receiver')
      setStatusTone('neutral')
      persistHostSession(nextInv)
      return
    }

    if (kind === 'resumed-host') {
      const saved = ssRead<{ hostSecret?: string } | null>(HOST_SESSION_KEY, null)
      const nextInv: InviteInfo = {
        token: p.token,
        code: p.code,
        hostSecret: inviteRef.current?.hostSecret || saved?.hostSecret,
        expires: p.expires,
        hasPassword: !!p.hasPassword,
        requireApproval: !!p.requireApproval,
        oneTime: !!p.oneTime,
        max: p.max || 8
      }
      inviteRef.current = nextInv
      setInvite(nextInv)
      setHostSettings(prev => ({
        ...prev,
        requireApproval: !!p.requireApproval,
        oneTime: !!p.oneTime,
        max: p.max || 8
      }))
      const hasApproved = Array.isArray(p.guests) && p.guests.some((g: any) => g.approved)
      setStatusText(hasApproved ? 'Reconnecting to receiver…' : 'Waiting for receiver')
      setStatusTone('neutral')
      persistHostSession(nextInv)
      return
    }

    if (kind === 'settings-updated') {
      if (inviteRef.current) {
        const nextInv: InviteInfo = {
          ...inviteRef.current,
          expires: p.expires,
          hasPassword: !!p.hasPassword,
          requireApproval: !!p.requireApproval,
          oneTime: !!p.oneTime,
          max: p.max || 8
        }
        inviteRef.current = nextInv
        setInvite(nextInv)
        persistHostSession(nextInv)
      }
      return
    }

    if (kind === 'joined') {
      let tok = receiveTokenRef.current
      if (p.token && !tok) {
        tok = p.token
        receiveTokenRef.current = tok
        setReceiveToken(tok)
        history.replaceState(null, '', '/#' + tok)
      }
      if (tok) {
        const existing = ssRead<Record<string, unknown>>(guestSessionKey(tok), {})
        ssSave(guestSessionKey(tok), { ...existing, token: tok, guestId: p.id, guestSecret: p.guestSecret })
      }
      setPasswordRequired(false)
      setPasswordError('')
      setReconnectFailed(false)
      if (!p.hostOnline) {
        guestHostOnlineRef.current = false
        setGuestHostOnline(false)
        setStatusText('Waiting for sender')
        setStatusTone('warn')
      } else {
        guestHostOnlineRef.current = true
        setGuestHostOnline(true)
        setStatusText(p.requireApproval ? 'Waiting for sender approval' : 'Connecting…')
        setStatusTone('neutral')
      }
      return
    }

    if (kind === 'resumed-guest') {
      setPasswordRequired(false)
      setPasswordError('')
      setReconnectFailed(false)
      const online = !!p.hostOnline
      guestHostOnlineRef.current = online
      setGuestHostOnline(online)
      if (!online) {
        setStatusText('Waiting for sender')
        setStatusTone('warn')
      }
      return
    }

    if (kind === 'password-required') {
      setPasswordRequired(true)
      setPasswordError('')
      setStatusText('Password required')
      setStatusTone('warn')
      return
    }

    if (kind === 'host-offline') {
      guestHostOnlineRef.current = false
      setGuestHostOnline(false)
      const hasOpen = guestPeerRef.current?.channel?.readyState === 'open'
      if (!hasOpen) {
        guestEngineRef.current?.suspend('The sender is offline. Waiting for them to reconnect.')
        setStatusText('Waiting for sender')
        setStatusTone('warn')
      }
      return
    }

    if (kind === 'host-online') {
      guestHostOnlineRef.current = true
      setGuestHostOnline(true)
      setStatusText('Connecting…')
      setStatusTone('neutral')
      return
    }

    if (kind === 'guest-offline') {
      const entry = hostEnginesRef.current.get(p.id)
      if (entry) {
        entry.engine.suspend('Connection interrupted. Reconnecting…')
        setStatusText('Receiver reconnecting…')
        setStatusTone('warn')
      }
      return
    }

    if (kind === 'reconnecting') {
      if (roleRef.current === 'host') {
        setStatusText('Connection interrupted. Reconnecting…')
        setStatusTone('warn')
      } else if (roleRef.current === 'guest') {
        if (guestPeerRef.current?.channel?.readyState !== 'open') {
          setStatusText('Connection interrupted. Reconnecting…')
          setStatusTone('warn')
        }
      }
      return
    }

    if (kind === 'reconnect-failed') {
      setReconnectFailed(true)
      setStatusText('Connection interrupted')
      setStatusTone('error')
      return
    }

    if (kind === 'request') {
      setApprovalRequests(prev => [...prev.filter(r => r.id !== p.id), { id: p.id, name: p.name, type: p.type }])
      setStatusText('Approval requested')
      setStatusTone('warn')
      return
    }

    if (kind === 'status') {
      const entry = hostEnginesRef.current.get(p.id)
      if (entry) {
        entry.peer.route = p.message
        if (p.attempts !== undefined) entry.peer.restarts = p.attempts
        syncHostPeersList()
      }
      if (p.message && p.message.includes('Reconnecting')) {
        if (roleRef.current === 'guest') {
          if (!guestHostOnlineRef.current) {
            guestEngineRef.current?.suspend('The sender is offline. Waiting for them to reconnect.')
            setStatusText('Waiting for sender')
            setStatusTone('warn')
          } else {
            guestEngineRef.current?.suspend('Connection interrupted. Reconnecting…')
            setStatusText('Connection interrupted. Reconnecting…')
            setStatusTone('warn')
          }
        } else {
          entry?.engine.suspend('Connection interrupted. Reconnecting…')
          setStatusText('Connection interrupted. Reconnecting…')
          setStatusTone('warn')
        }
      }
      return
    }

    if (kind === 'error') {
      if (p.code === 'INVALID_PASSWORD') {
        setPasswordRequired(true)
        setPasswordError(p.message || 'Incorrect password.')
        setStatusText('Password required')
        setStatusTone('warn')
        return
      }
      if (['EXPIRED', 'REVOKED', 'USED', 'AUTH_FAILED', 'NOT_FOUND', 'CANCELLED'].includes(p.code)) {
        if (roleRef.current === 'host') ssDel(HOST_SESSION_KEY)
        if (roleRef.current === 'guest' && receiveTokenRef.current) {
          ssDel(guestSessionKey(receiveTokenRef.current))
          ssDel('beam:tx:' + receiveTokenRef.current)
        }
      }
      setFatalError(p.message || 'Sharing session unavailable.')
      setStatusText(p.code === 'EXPIRED' ? 'Sharing link expired' : 'Unavailable')
      setStatusTone('error')
      return
    }

    if (kind === 'left') {
      setApprovalRequests(prev => prev.filter(r => r.id !== p.id))
      if (roleRef.current === 'host') {
        const entry = hostEnginesRef.current.get(p.id)
        if (entry) {
          entry.engine.close()
          hostEnginesRef.current.delete(p.id)
          syncHostPeersList()
        }
        setStatusText(hostEnginesRef.current.size ? 'Receiver connected' : 'Waiting for receiver')
        setStatusTone(hostEnginesRef.current.size ? 'connected' : 'neutral')
      } else {
        if (guestPeerRef.current?.id === p.id) {
          guestEngineRef.current?.close()
          guestEngineRef.current = null
          guestPeerRef.current = null
          setGuestSnapshot(null)
        }
      }
      return
    }

    if (kind !== 'peer') return

    setReconnectFailed(false)

    if (roleRef.current === 'host') {
      const existing = hostEnginesRef.current.get(p.id)
      if (existing) {
        existing.peer.pc = p.pc
        existing.peer.channel = p.channel
        existing.peer.sas = p.sas
        existing.engine.attach(p.channel, p.pc)
        setStatusText('Receiver connected')
        setStatusTone('connected')
        syncHostPeersList()
        return
      }

      const peerInfo: PeerInfo = {
        id: p.id,
        name: p.name,
        type: p.type,
        sas: p.sas,
        pc: p.pc,
        channel: p.channel,
        route: 'Connected',
        restarts: 0,
        transferStarted: false,
        waitingReselect: false,
        snapshot: null
      }
      const sessionKey = (inviteRef.current?.token || 'host') + ':' + p.id
      const engine = setup(
        p.channel,
        null,
        (f: TaggedFile) => handleReceivedFile(f),
        (h: Parameters<typeof recordHistory>[0]) => recordHistory(h, p.name),
        p.pc,
        {
          headless: true,
          sessionKey,
          onSnapshot: (snap: TransferSnapshot | null) => {
            peerInfo.snapshot = snap
            syncHostPeersList()
          },
          onStateChange: (s: { state: string; started: boolean; ended: boolean }) => {
            peerInfo.transferStarted = !!(s.started && !s.ended)
            if (s.state === 'need-reselect') {
              peerInfo.waitingReselect = true
              needsReselectRef.current = true
              setNeedsReselect(true)
              setStatusText('Reselect files to resume')
              setStatusTone('warn')
            } else if (s.state === 'waiting' || s.state === 'ready') {
              setStatusText(hostEnginesRef.current.size ? 'Receiver connected' : 'Waiting for receiver')
              setStatusTone(hostEnginesRef.current.size ? 'connected' : 'neutral')
            } else if (s.state === 'transferring') {
              setStatusText('Sending files')
              setStatusTone('connected')
            } else if (s.state === 'suspended') {
              setStatusText('Connection interrupted. Reconnecting…')
              setStatusTone('warn')
            } else if (s.state === 'completed') {
              setStatusText('Transfer completed')
              setStatusTone('connected')
            } else if (s.state === 'failed') {
              setStatusText('Transfer failed')
              setStatusTone('error')
            }
            syncHostPeersList()
          },
          onNeedReselect: () => {
            peerInfo.waitingReselect = true
            needsReselectRef.current = true
            setNeedsReselect(true)
            syncHostPeersList()
          }
        }
      )
      hostEnginesRef.current.set(p.id, { peer: peerInfo, engine })
      syncHostPeersList()
      setStatusText('Receiver connected')
      setStatusTone('connected')

      if (prefsRef.current.identity) {
        authenticate(p, true, () => {}, () => {})
      }

      if (modeRef.current === 'send') {
        const savedTxOut = ssRead('beam:tx-out:' + sessionKey, null)
        if (selectedRef.current.length && savedTxOut) {
          try {
            engine.restoreOffer(savedTxOut)
            engine.provideFiles(selectedRef.current)
          } catch (e: any) { inform(e?.message || 'Could not restore transfer.', true) }
        } else if (selectedRef.current.length) {
          try { engine.send(selectedRef.current) } catch (e: any) { inform(e?.message || 'Could not send files.', true) }
        } else if (needsReselectRef.current && restoredMetasRef.current.length) {
          peerInfo.waitingReselect = true
          try { engine.restoreOffer(restoredMetasRef.current) } catch (e: any) { inform(e?.message || 'Could not restore offer.', true) }
        }
      }
      return
    }

    // Guest peer
    const peerObj: PeerInfo = {
      id: p.id,
      name: p.name,
      type: p.type,
      sas: p.sas,
      pc: p.pc,
      channel: p.channel,
      route: 'Connected',
      restarts: 0,
      transferStarted: false,
      waitingReselect: false,
      snapshot: null
    }
    guestPeerRef.current = peerObj
    guestHostOnlineRef.current = true
    setGuestHostOnline(true)
    setPasswordRequired(false)
    setPasswordError('')
    setGuestSas(p.sas || '')

    if (guestEngineRef.current) {
      guestEngineRef.current.attach(p.channel, p.pc)
    } else {
      guestEngineRef.current = setup(
        p.channel,
        null,
        handleReceivedFile,
        (h: Parameters<typeof recordHistory>[0]) => recordHistory(h, p.name || 'Sender'),
        p.pc,
        {
          headless: true,
          sessionKey: receiveTokenRef.current || p.id,
          onSnapshot: (snap: TransferSnapshot | null) => setGuestSnapshot(snap),
          onStateChange: (s: { state: string }) => {
            if (s.state === 'waiting' || s.state === 'ready') {
              setStatusText('Ready to download')
              setStatusTone('connected')
            } else if (s.state === 'transferring') {
              setStatusText('Receiving files')
              setStatusTone('connected')
            } else if (s.state === 'suspended') {
              setStatusText('Connection interrupted. Reconnecting…')
              setStatusTone('warn')
            } else if (s.state === 'completed') {
              setStatusText('Transfer completed')
              setStatusTone('connected')
            } else if (s.state === 'failed') {
              setStatusText('Transfer failed')
              setStatusTone('error')
            } else if (s.state === 'cancelled') {
              setStatusText('Cancelled')
              setStatusTone('neutral')
            }
          }
        }
      )
    }

    if (prefsRef.current.identity) {
      authenticate(p, false, () => {}, () => {})
    }

    if (p.mode === 'drop') {
      modeRef.current = 'drop'
      setMode('drop')
      setStatusText('Ready to send files')
      setStatusTone('connected')
    } else {
      setStatusText('Connected')
      setStatusTone('connected')
    }
  }, [handleReceivedFile, inform, persistHostSession, recordHistory, syncHostPeersList])

  const startAutoHostSession = useCallback((initialMode: 'send' | 'drop' = 'send', filesForSession?: TaggedFile[]) => {
    if (unsupported) return inform('Open Beam over HTTPS in a supported browser.', true)
    const defaults: HostSettings = {
      password: '',
      requireApproval: false,
      oneTime: false,
      minutes: 15,
      max: 8,
      showVerify: false
    }
    roleRef.current = 'host'
    modeRef.current = initialMode
    needsReselectRef.current = false
    setRole('host')
    setMode(initialMode)
    setNeedsReselect(false)
    setRestoredMetas([])
    setLinkRevoked(false)
    setFatalError(null)
    setReconnectFailed(false)
    setApprovalRequests([])
    setHostSettings(defaults)
    setStatusText('Preparing link…')
    setStatusTone('neutral')

    if (filesForSession) {
      selectedRef.current = filesForSession
      setSelectedFiles(filesForSession)
      inlinePayloadsRef.current = buildInlinePayloads(filesForSession)
    }

    sessionRef.current = connect({
      mode: initialMode,
      name: prefsRef.current.name,
      type: deviceType,
      password: defaults.password,
      minutes: defaults.minutes,
      max: defaults.max,
      requireApproval: defaults.requireApproval,
      oneTime: defaults.oneTime
    }, onSessionEvent)
  }, [inform, onSessionEvent, unsupported])

  const cancelSharing = useCallback((ask = true) => {
    const anyActive = [...hostEnginesRef.current.values()].some(x => x.peer.transferStarted)
    if (ask && anyActive && !confirm('Cancel sharing and stop active transfers?')) return
    const tok = inviteRef.current?.token
    if (tok) {
      for (const id of hostEnginesRef.current.keys()) ssDel('beam:tx-out:' + tok + ':' + id)
    }
    ssDel(HOST_SESSION_KEY)
    for (const x of hostEnginesRef.current.values()) {
      try { x.engine.close() } catch {}
    }
    hostEnginesRef.current.clear()
    sessionRef.current?.cancel()
    sessionRef.current = null
    roleRef.current = 'idle'
    modeRef.current = 'send'
    inviteRef.current = null
    selectedRef.current = []
    restoredMetasRef.current = []
    restoredInlineRef.current = []
    inlinePayloadsRef.current = {}
    needsReselectRef.current = false

    setHostPeers([])
    setApprovalRequests([])
    setInvite(null)
    setSelectedFiles([])
    setRestoredMetas([])
    setNeedsReselect(false)
    setLinkRevoked(false)
    setFatalError(null)
    setReconnectFailed(false)
    clearAllReceived()
    setRole('idle')
    setMode('send')
    setStatusText('Ready')
    setStatusTone('neutral')
  }, [clearAllReceived])

  const addSenderFiles = useCallback((incomingFiles: File[]) => {
    if (!incomingFiles.length) return
    if (roleRef.current === 'guest' && modeRef.current === 'drop') {
      if (!guestEngineRef.current) return inform('Waiting for connection to finish…', true)
      try { guestEngineRef.current.send(incomingFiles) } catch (e: any) { inform(e?.message || 'Could not send files.', true) }
      return
    }
    const anyActive = [...hostEnginesRef.current.values()].some(x => x.peer.transferStarted)
    if (roleRef.current === 'host' && anyActive) {
      return inform('Wait for the active transfer to finish before changing files.', true)
    }
    const next = [...selectedRef.current]
    for (const raw of incomingFiles) {
      if (next.length >= 100) { inform('Up to 100 files per share', true); break }
      const f = raw as TaggedFile
      f.path = f.path || f.webkitRelativePath || f.name
      if (next.some(g => g.path === f.path && g.size === f.size && g.lastModified === f.lastModified)) {
        inform('Duplicate file skipped')
        continue
      }
      next.push(f)
    }
    if (!next.length) return

    if (!sessionRef.current || roleRef.current !== 'host') {
      startAutoHostSession('send', next)
    } else {
      selectedRef.current = next
      setSelectedFiles(next)
      needsReselectRef.current = false
      setNeedsReselect(false)
      inlinePayloadsRef.current = buildInlinePayloads(next)
      persistHostSession(inviteRef.current, next)
      for (const x of hostEnginesRef.current.values()) {
        try { x.engine.updateFiles(next) } catch {}
      }
    }
  }, [inform, persistHostSession, startAutoHostSession])

  const removeSenderFile = useCallback((index: number) => {
    const anyActive = [...hostEnginesRef.current.values()].some(x => x.peer.transferStarted)
    if (anyActive) return inform('Cannot remove files after download has started.', true)
    const next = selectedRef.current.filter((_, i) => i !== index)
    if (!next.length) {
      cancelSharing(false)
      return
    }
    selectedRef.current = next
    setSelectedFiles(next)
    inlinePayloadsRef.current = buildInlinePayloads(next)
    persistHostSession(inviteRef.current, next)
    for (const x of hostEnginesRef.current.values()) {
      try { x.engine.updateFiles(next) } catch {}
    }
  }, [cancelSharing, inform, persistHostSession])

  const handleReselectFiles = useCallback((files: File[]) => {
    const pool = [...files] as TaggedFile[]
    const used = new Set<number>()
    const matched: TaggedFile[] = []
    const missing: string[] = []
    const metas = restoredMetasRef.current
    const inlines = restoredInlineRef.current

    for (let i = 0; i < metas.length; i++) {
      const meta = metas[i]
      if (inlines[i]) {
        matched[i] = inlines[i]
        continue
      }
      let idx = pool.findIndex((f, j) => !used.has(j) &&
        (f.path || f.webkitRelativePath || f.name) === meta.path &&
        f.name === meta.name && f.size === meta.size)
      if (idx < 0) {
        idx = pool.findIndex((f, j) => !used.has(j) && f.name === meta.name && f.size === meta.size)
      }
      if (idx < 0) missing.push(meta.name)
      else {
        const f = pool[idx]
        f.path = meta.path
        f.kind = meta.kind
        used.add(idx)
        matched[i] = f
      }
    }

    if (missing.length) {
      return inform(`Selected files do not match (${missing.slice(0, 2).join(', ')}${missing.length > 2 ? '…' : ''}).`, true)
    }

    selectedRef.current = matched
    setSelectedFiles(matched)
    needsReselectRef.current = false
    setNeedsReselect(false)
    restoredMetasRef.current = []
    setRestoredMetas([])
    restoredInlineRef.current = []
    inlinePayloadsRef.current = buildInlinePayloads(matched)
    persistHostSession(inviteRef.current, matched, [])
    inform('Files verified and ready')

    for (const x of hostEnginesRef.current.values()) {
      try {
        if (x.peer.waitingReselect) {
          x.engine.provideFiles(matched)
          x.peer.waitingReselect = false
        } else {
          x.engine.updateFiles(matched)
        }
      } catch (e: any) {
        inform(e?.message || 'Could not resume transfer.', true)
      }
    }
    syncHostPeersList()
  }, [inform, persistHostSession, syncHostPeersList])

  const startGuestSession = useCallback((opts: { token?: string; code?: string; password?: string }) => {
    if (unsupported) return inform('Open Beam over HTTPS in a supported browser.', true)
    const tok = opts.token || null
    const saved = tok ? ssRead<{ guestId?: string; guestSecret?: string } | null>(guestSessionKey(tok), null) : null

    roleRef.current = 'guest'
    modeRef.current = 'send'
    receiveTokenRef.current = tok
    guestHostOnlineRef.current = true
    setRole('guest')
    setMode('send')
    setReceiveToken(tok)
    setGuestHostOnline(true)
    setPasswordRequired(false)
    setPasswordError('')
    setFatalError(null)
    setReconnectFailed(false)
    setGuestSas('')
    setGuestSnapshot(null)
    clearAllReceived()
    setStatusText('Connecting…')
    setStatusTone('neutral')

    if (tok) {
      const savedTx = ssRead<{ files?: FileMeta[] } | null>('beam:tx:' + tok, null)
      if (savedTx) {
        guestEngineRef.current = setup(
          null,
          null,
          handleReceivedFile,
          (h: Parameters<typeof recordHistory>[0]) => recordHistory(h, 'Sender'),
          null,
          {
            headless: true,
            sessionKey: tok,
            onSnapshot: (snap: TransferSnapshot | null) => setGuestSnapshot(snap),
            onStateChange: (s: { state: string }) => {
              if (s.state === 'waiting' || s.state === 'ready') {
                setStatusText('Ready to download')
                setStatusTone('connected')
              } else if (s.state === 'transferring') {
                setStatusText('Receiving files')
                setStatusTone('connected')
              } else if (s.state === 'suspended') {
                setStatusText('Connection interrupted. Reconnecting…')
                setStatusTone('warn')
              } else if (s.state === 'completed') {
                setStatusText('Transfer completed')
                setStatusTone('connected')
              } else if (s.state === 'failed') {
                setStatusText('Transfer failed')
                setStatusTone('error')
              }
            }
          }
        )
        guestEngineRef.current.restoreIncoming(savedTx.files, savedTx).catch(() => {})
      }
    }

    sessionRef.current = connect({
      token: tok || undefined,
      code: opts.code,
      guestId: saved?.guestId,
      guestSecret: saved?.guestSecret,
      password: opts.password || '',
      name: prefsRef.current.name,
      type: deviceType
    }, onSessionEvent)
  }, [clearAllReceived, handleReceivedFile, inform, onSessionEvent, recordHistory, unsupported])

  const leaveGuestSession = useCallback(() => {
    const active = guestSnapshot && !guestSnapshot.ended
    if (active && !confirm('Leave this session and stop receiving?')) return
    const tok = receiveTokenRef.current
    if (tok) {
      ssDel(guestSessionKey(tok))
      ssDel('beam:tx:' + tok)
    }
    try { guestEngineRef.current?.close() } catch {}
    guestEngineRef.current = null
    guestPeerRef.current = null
    sessionRef.current?.close()
    sessionRef.current = null
    roleRef.current = 'idle'
    receiveTokenRef.current = null

    setGuestSnapshot(null)
    clearAllReceived()
    setRole('idle')
    setReceiveToken(null)
    setFatalError(null)
    setReconnectFailed(false)
    history.replaceState(null, '', '/')
    setStatusText('Ready')
    setStatusTone('neutral')
  }, [clearAllReceived, guestSnapshot])

  const applyHostSettings = useCallback((patch: Partial<HostSettings> & { clearPassword?: boolean }) => {
    if (!sessionRef.current || roleRef.current !== 'host') return
    const mins = Number(patch.minutes ?? hostSettingsRef.current.minutes) || 15
    const oneTime = patch.oneTime ?? hostSettingsRef.current.oneTime
    const requireApproval = patch.requireApproval ?? hostSettingsRef.current.requireApproval
    const showVerify = patch.showVerify ?? hostSettingsRef.current.showVerify
    const max = oneTime ? 1 : 8

    const wirePatch: Record<string, unknown> = {
      requireApproval,
      oneTime,
      minutes: mins,
      max
    }
    if (patch.clearPassword) wirePatch.password = ''
    else if (patch.password) wirePatch.password = patch.password

    const nextSettings: HostSettings = {
      password: patch.clearPassword ? '' : (patch.password || hostSettingsRef.current.password),
      requireApproval,
      oneTime,
      minutes: mins,
      max,
      showVerify
    }
    setHostSettings(nextSettings)
    sessionRef.current.updateSettings(wirePatch)
    persistHostSession(inviteRef.current, selectedRef.current, restoredMetasRef.current, nextSettings)
    inform('Settings updated')
  }, [inform, persistHostSession])

  const revokeHostLink = useCallback(() => {
    sessionRef.current?.revoke()
    setLinkRevoked(true)
    setStatusText('Link invalidated')
    setStatusTone('warn')
    inform('Sharing link invalidated')
  }, [inform])

  const copyText = useCallback(async (val: string, okMsg = 'Copied') => {
    try {
      await navigator.clipboard.writeText(val)
      inform(okMsg)
    } catch {
      inform('Could not copy automatically. Copy the link from the box.', true)
    }
  }, [inform])

  const shareTextOrLink = useCallback((kind: 'text' | 'links', body: string, titleLabel = '') => {
    let clean = body
    if (!clean.trim()) return inform('Enter content first', true)
    if (kind === 'links') {
      const u = new URL(clean.trim())
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) {
        throw Error('Use a public HTTP or HTTPS link')
      }
      clean = u.href
    }
    const safeTitle = titleLabel.trim().replace(/[\\/:*?"<>|]/g, '_') || `${kind === 'links' ? 'Link' : 'Note'} ${selectedRef.current.length + 1}`
    const f = new File([clean], safeTitle + '.txt', { type: 'text/plain' }) as TaggedFile
    f.kind = kind === 'links' ? 'link' : 'text'
    f._inlineText = clean
    setActiveDialog(null)
    addSenderFiles([f])
  }, [addSenderFiles, inform])

  const toggleWakeLock = useCallback(async () => {
    if (!navigator.wakeLock) return
    if (wakeLockRef.current) {
      await wakeLockRef.current.release()
      wakeLockRef.current = null
      setWakeLocked(false)
      return inform('Screen wake lock released')
    }
    wakeLockRef.current = await navigator.wakeLock.request('screen')
    wakeLockRef.current.onrelease = () => setWakeLocked(false)
    setWakeLocked(true)
    inform('Screen will stay awake while visible')
  }, [inform])

  // Restore host session or open link fragment on boot & hashchange
  useEffect(() => {
    const restoreHostFromStorage = () => {
      const saved = ssRead<{
        token?: string
        code?: string
        hostSecret?: string
        expires?: number
        mode?: 'send' | 'drop'
        hasPassword?: boolean
        requireApproval?: boolean
        oneTime?: boolean
        minutes?: number
        max?: number
        showVerify?: boolean
        files?: FileMeta[]
        inlinePayloads?: Record<number, { text: string; name: string; kind: string; type: string }>
      } | null>(HOST_SESSION_KEY, null)

      if (!saved || !saved.token || !saved.hostSecret) return false
      if (saved.expires && saved.expires <= Date.now()) {
        ssDel(HOST_SESSION_KEY)
        return false
      }

      const inv: InviteInfo = {
        token: saved.token,
        code: saved.code || '',
        hostSecret: saved.hostSecret,
        expires: saved.expires || Date.now() + 900000,
        hasPassword: !!saved.hasPassword,
        requireApproval: !!saved.requireApproval,
        oneTime: !!saved.oneTime,
        max: saved.max || 8
      }
      const hs: HostSettings = {
        password: '',
        requireApproval: !!saved.requireApproval,
        oneTime: !!saved.oneTime,
        minutes: saved.minutes || 15,
        max: saved.max || 8,
        showVerify: !!saved.showVerify
      }
      const metas = Array.isArray(saved.files) ? saved.files : []
      const payloads = saved.inlinePayloads || {}
      inlinePayloadsRef.current = payloads

      const reconstructed: TaggedFile[] = []
      const restoredMode = saved.mode || 'send'
      let allInline = restoredMode === 'send' && metas.length > 0
      for (let i = 0; i < metas.length; i++) {
        const inline = payloads[i]
        if (inline && typeof inline.text === 'string') {
          const f = new File([inline.text], inline.name || metas[i].name, { type: inline.type || 'text/plain' }) as TaggedFile
          f.kind = inline.kind || metas[i].kind
          f.path = metas[i].path
          f._inlineText = inline.text
          reconstructed[i] = f
        } else {
          allInline = false
        }
      }

      roleRef.current = 'host'
      modeRef.current = restoredMode
      inviteRef.current = inv
      hostSettingsRef.current = hs
      restoredMetasRef.current = metas

      if (allInline) {
        selectedRef.current = reconstructed
        restoredInlineRef.current = []
        needsReselectRef.current = false
        setSelectedFiles(reconstructed)
        setNeedsReselect(false)
      } else {
        selectedRef.current = []
        restoredInlineRef.current = reconstructed
        const reselect = restoredMode === 'send' && metas.length > 0
        needsReselectRef.current = reselect
        setSelectedFiles([])
        setNeedsReselect(reselect)
      }

      setRole('host')
      setMode(restoredMode)
      setInvite(inv)
      setHostSettings(hs)
      setRestoredMetas(metas)
      setStatusText('Reconnecting…')
      setStatusTone('neutral')

      sessionRef.current = connect({
        token: saved.token,
        hostSecret: saved.hostSecret,
        mode: restoredMode,
        name: prefsRef.current.name,
        type: deviceType
      }, onSessionEvent)
      return true
    }

    const openFragment = () => {
      const hash = location.hash.slice(1)
      if (!hash) return false
      if (hash.startsWith('share=')) {
        history.replaceState(null, '', '/')
        if (sessionRef.current) {
          inform('Finish your current share before opening shared text.', true)
          return true
        }
        try {
          if (hash.length > 200000) throw Error()
          const text = decodeURIComponent(hash.slice(6))
          if (text.length > 16000) throw Error()
          setActiveDialog({ type: 'editor', kind: 'text', initialValue: text })
        } catch {
          inform('Invalid or oversized shared text', true)
        }
        return true
      }
      if (/^[a-f0-9]{48}$/.test(hash)) {
        if (sessionRef.current && receiveTokenRef.current === hash) return true
        if (sessionRef.current) {
          sessionRef.current.close()
          sessionRef.current = null
          hostEnginesRef.current.clear()
        }
        startGuestSession({ token: hash })
        return true
      }
      inform('Invalid sharing link', true)
      return false
    }

    if (!unsupported) {
      if (!openFragment()) {
        restoreHostFromStorage()
      }
    } else {
      setStatusText('Sharing unavailable')
      setStatusTone('error')
    }

    const onHash = () => openFragment()
    const onOffline = () => {
      setStatusText('Connection interrupted. Reconnecting…')
      setStatusTone('warn')
    }
    const onOnline = () => {
      if (sessionRef.current) sessionRef.current.retry()
      else {
        setStatusText('Ready')
        setStatusTone('neutral')
      }
    }

    window.addEventListener('hashchange', onHash)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    if (!navigator.onLine) onOffline()

    return () => {
      window.removeEventListener('hashchange', onHash)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [inform, onSessionEvent, startGuestSession, unsupported])

  // Global drag & drop support
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      e.preventDefault()
      setIsDragging(true)
    }
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setIsDragging(false)
    }
    const onDrop = async (e: DragEvent) => {
      e.preventDefault()
      setIsDragging(false)
      if (roleRef.current === 'host' && [...hostEnginesRef.current.values()].some(x => x.peer.transferStarted)) {
        return inform('Wait for the active transfer to finish before adding files.', true)
      }
      const items = [...(e.dataTransfer?.items || [])]
      const entries = items.map(i => i.webkitGetAsEntry?.()).filter((x): x is FileSystemEntry => !!x)
      if (!entries.length) {
        addSenderFiles([...(e.dataTransfer?.files || [])])
        return
      }
      const collected: TaggedFile[] = []
      try {
        for (const entry of entries) await walkEntry(entry, collected)
        addSenderFiles(collected)
        if (collected.length === 100) inform('Batch limit reached (100 files).')
      } catch (err: any) {
        inform(err?.message || 'Could not read dropped files.', true)
      }
    }

    document.addEventListener('dragover', onDragOver)
    document.addEventListener('dragleave', onDragLeave)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('dragleave', onDragLeave)
      document.removeEventListener('drop', onDrop)
    }
  }, [addSenderFiles, inform])

  // Register Service Worker
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').then(r => {
        if (r.waiting) inform('Update ready. Refresh after sharing.')
        r.onupdatefound = () => {
          const sw = r.installing
          if (!sw) return
          sw.onstatechange = () => {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) {
              inform('Update ready. Refresh after sharing.')
            }
          }
        }
      }).catch(() => {})
    }
  }, [inform])

  return {
    unsupported,
    prefs,
    updatePrefs,
    role,
    mode,
    statusText,
    statusTone,
    isDragging,
    selectedFiles,
    restoredMetas,
    needsReselect,
    invite,
    hostSettings,
    linkRevoked,
    approvalRequests,
    hostPeers,
    receiveToken,
    guestHostOnline,
    passwordRequired,
    passwordError,
    guestSnapshot,
    guestSas,
    receivedItems,
    reconnectFailed,
    fatalError,
    activeDialog,
    setActiveDialog,
    wakeLocked,
    toggleWakeLock,
    addSenderFiles,
    removeSenderFile,
    handleReselectFiles,
    startDropHost: () => startAutoHostSession('drop'),
    cancelSharing,
    applyHostSettings,
    revokeHostLink,
    approveRequest: (id: string) => {
      sessionRef.current?.approve(id)
      setApprovalRequests(prev => prev.filter(r => r.id !== id))
    },
    rejectRequest: (id: string) => {
      sessionRef.current?.reject(id)
      setApprovalRequests(prev => prev.filter(r => r.id !== id))
    },
    disconnectPeer: (id: string) => {
      sessionRef.current?.disconnect(id)
      onSessionEvent('left', { id })
    },
    startGuestSession,
    submitGuestPassword: (pw: string) => sessionRef.current?.submitPassword(pw),
    retryConnection: () => {
      setReconnectFailed(false)
      sessionRef.current?.retry()
    },
    leaveGuestSession,
    dismissReceivedItem,
    saveAllAsZip,
    copyText,
    shareTextOrLink,
    inform,
    getHistory: () => readLocal<HistoryRecord[]>('history', []),
    clearHistory: () => saveLocal('history', []),
    removeHistoryAt: (idx: number) => saveLocal('history', readLocal<HistoryRecord[]>('history', []).filter((_, i) => i !== idx)),
    getTrusted: () => readLocal<Record<string, { name: string; time: number }>>('trusted', {}),
    forgetTrusted: (id: string) => {
      const list = readLocal<Record<string, { name: string; time: number }>>('trusted', {})
      delete list[id]
      saveLocal('trusted', list)
    },
    getDiagnostics: () => ({
      secure: isSecureContext,
      rtc: !!window.RTCPeerConnection,
      disk: !!window.showSaveFilePicker,
      folderWrite: !!window.showDirectoryPicker,
      folderRead: 'webkitdirectory' in document.createElement('input'),
      opfs: !!navigator.storage?.getDirectory,
      clipboard: !!navigator.clipboard,
      camera: !!navigator.mediaDevices,
      nativeShare: !!navigator.share,
      wakeLock: !!navigator.wakeLock,
      serviceWorker: 'serviceWorker' in navigator,
      connections: [...hostEnginesRef.current.values()].map(x => ({
        state: x.peer.pc?.connectionState,
        ice: x.peer.pc?.iceConnectionState,
        route: x.peer.route,
        restarts: x.peer.restarts
      }))
    })
  }
}
