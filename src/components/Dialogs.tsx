import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Button } from '@astryxdesign/core/Button'
import { Text } from '@astryxdesign/core/Text'
import { TextInput } from '@astryxdesign/core/TextInput'
import { TextArea } from '@astryxdesign/core/TextArea'
import { Switch } from '@astryxdesign/core/Switch'
import { Selector } from '@astryxdesign/core/Selector'
import { Divider } from '@astryxdesign/core/Divider'
import { Link } from '@astryxdesign/core/Link'
import type { ActiveDialog, HostSettings, InviteInfo, Prefs, ReceivedItem } from '../types'
import { formatBytes } from '../useBeamSession'

interface DialogsProps {
  activeDialog: ActiveDialog
  onClose: () => void
  onOpenDialog: (d: ActiveDialog) => void
  prefs: Prefs
  onSavePrefs: (p: Partial<Prefs>) => void
  invite: InviteInfo | null
  hostSettings: HostSettings
  onApplyHostSettings: (patch: Partial<HostSettings> & { clearPassword?: boolean }) => void
  onRevokeLink: () => void
  onJoinCodeOrLink: (opts: { code?: string; password?: string }) => void
  onShareTextOrLink: (kind: 'text' | 'links', body: string, titleLabel?: string) => void
  onInform: (msg: string, isError?: boolean) => void
  onCopy: (val: string) => void
  wakeLocked: boolean
  onToggleWake: () => void
  getHistory: () => Array<{ name: string; size: number; direction: string; status: string; device: string; at: number }>
  clearHistory: () => void
  removeHistoryAt: (idx: number) => void
  getTrusted: () => Record<string, { name: string; time: number }>
  forgetTrusted: (id: string) => void
  getDiagnostics: () => Record<string, unknown>
}

export function Dialogs({
  activeDialog,
  onClose,
  onOpenDialog,
  prefs,
  onSavePrefs,
  invite,
  hostSettings,
  onApplyHostSettings,
  onRevokeLink,
  onJoinCodeOrLink,
  onShareTextOrLink,
  onInform,
  onCopy,
  wakeLocked,
  onToggleWake,
  getHistory,
  clearHistory,
  removeHistoryAt,
  getTrusted,
  forgetTrusted,
  getDiagnostics
}: DialogsProps) {
  const [receiveInput, setReceiveInput] = useState('')
  const [receivePw, setReceivePw] = useState('')

  const [editorBody, setEditorBody] = useState('')
  const [editorTitle, setEditorTitle] = useState('')

  const [advPw, setAdvPw] = useState('')
  const [advClearPw, setAdvClearPw] = useState(false)
  const [advApproval, setAdvApproval] = useState(false)
  const [advOneTime, setAdvOneTime] = useState(false)
  const [advVerify, setAdvVerify] = useState(false)
  const [advMinutes, setAdvMinutes] = useState('15')

  const [setName, setSetName] = useState('')
  const [setHistory, setSetHistory] = useState(false)
  const [setIdentity, setSetIdentity] = useState(false)
  const [, setVersion] = useState(0)

  const [zoomed, setZoomed] = useState(false)
  const [pdfUrl, setPdfUrl] = useState('')

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const previewBoxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!activeDialog) return
    if (activeDialog.type === 'receive') {
      setReceiveInput(activeDialog.initialCode || '')
      setReceivePw('')
    } else if (activeDialog.type === 'editor') {
      setEditorBody(activeDialog.initialValue || '')
      setEditorTitle('')
    } else if (activeDialog.type === 'advanced') {
      setAdvPw(hostSettings.password || '')
      setAdvClearPw(false)
      setAdvApproval(!!hostSettings.requireApproval)
      setAdvOneTime(!!hostSettings.oneTime)
      setAdvVerify(!!hostSettings.showVerify)
      setAdvMinutes(String(hostSettings.minutes || 15))
    } else if (activeDialog.type === 'settings') {
      setSetName(prefs.name)
      setSetHistory(!!prefs.history)
      setSetIdentity(!!prefs.identity)
    } else if (activeDialog.type === 'preview') {
      setZoomed(false)
      if (activeDialog.item.previewTag === 'iframe') {
        const u = URL.createObjectURL(activeDialog.item.file.slice(0, activeDialog.item.size, 'application/pdf'))
        setPdfUrl(u)
        return () => URL.revokeObjectURL(u)
      }
      setPdfUrl('')
    }
  }, [activeDialog, hostSettings, prefs])

  // Camera QR Scanner lifecycle
  useEffect(() => {
    if (activeDialog?.type !== 'scan') return
    let cancelled = false
    let timer: ReturnType<typeof setInterval> | null = null
    let stream: MediaStream | null = null
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d', { willReadFrequently: true })

    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(s => {
      if (cancelled) {
        s.getTracks().forEach(t => t.stop())
        return
      }
      stream = s
      if (videoRef.current) {
        videoRef.current.srcObject = s
        videoRef.current.play().catch(() => {})
      }
      timer = setInterval(() => {
        const v = videoRef.current
        if (!v || !v.videoWidth || !ctx) return
        canvas.width = 640
        canvas.height = Math.min(1200, Math.round(640 * v.videoHeight / v.videoWidth))
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const result = BeamLib.scan(data, width, height)
        if (result?.data.startsWith(location.origin + '/#')) {
          cancelled = true
          if (timer) clearInterval(timer)
          stream?.getTracks().forEach(t => t.stop())
          onClose()
          location.hash = '#' + result.data.split('#')[1]
        }
      }, 250)
    }).catch(err => {
      if (!cancelled) {
        onOpenDialog({ type: 'receive' })
        onInform(err?.message || 'Camera unavailable.', true)
      }
    })

    return () => {
      cancelled = true
      if (timer) clearInterval(timer)
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [activeDialog, onClose, onInform, onOpenDialog])

  const submitReceive = () => {
    const v = receiveInput.trim()
    const token = v.startsWith(location.origin + '/#') ? v.split('#')[1] : v
    const digits = v.replace(/[\s-]/g, '')
    const numeric = /^\d{6}$/.test(digits)
    if (!numeric && !/^[a-f0-9]{48}$/.test(token)) {
      return onInform('Enter a 6-digit code or valid Beam sharing link', true)
    }
    onClose()
    if (!numeric) {
      location.hash = '#' + token
    } else {
      onJoinCodeOrLink({ code: digits, password: receivePw })
    }
  }

  const isPreview = activeDialog?.type === 'preview'

  return (
    <Dialog
      isOpen={!!activeDialog}
      onOpenChange={open => { if (!open) onClose() }}
      width={isPreview ? 820 : 480}
      purpose={activeDialog?.type === 'editor' || activeDialog?.type === 'advanced' || activeDialog?.type === 'settings' ? 'form' : 'info'}
    >
      {activeDialog?.type === 'receive' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Receive files" onOpenChange={open => { if (!open) onClose() }} />
          <TextInput
            label="Sharing link or 6-digit code"
            placeholder="123 456 or paste a link"
            value={receiveInput}
            onChange={setReceiveInput}
            onEnter={submitReceive}
            autoComplete="off"
          />
          <TextInput
            type="password"
            label="Password (if protected)"
            placeholder="Leave blank unless required"
            value={receivePw}
            onChange={setReceivePw}
            onEnter={submitReceive}
          />
          <HStack gap={2} wrap="wrap">
            <Button label="Continue" variant="primary" onClick={submitReceive} />
            {!!navigator.mediaDevices?.getUserMedia && (
              <Button label="Scan QR code" variant="secondary" onClick={() => onOpenDialog({ type: 'scan' })} />
            )}
          </HStack>
        </VStack>
      )}

      {activeDialog?.type === 'scan' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Scan sharing QR code" onOpenChange={open => { if (!open) onClose() }} />
          <video ref={videoRef} className="beam-scan-video" playsInline muted />
        </VStack>
      )}

      {activeDialog?.type === 'editor' && (
        <VStack gap={3} padding={4}>
          <DialogHeader
            title={activeDialog.kind === 'links' ? 'Share a link' : 'Share text'}
            onOpenChange={open => { if (!open) onClose() }}
          />
          <TextArea
            label={activeDialog.kind === 'links' ? 'Website URL' : 'Note, snippet or message'}
            value={editorBody}
            onChange={setEditorBody}
            rows={5}
          />
          {activeDialog.kind === 'links' && (
            <TextInput
              label="Optional title"
              value={editorTitle}
              onChange={setEditorTitle}
            />
          )}
          <Button
            label="Share now"
            variant="primary"
            onClick={() => {
              try {
                onShareTextOrLink(activeDialog.kind, editorBody, editorTitle)
              } catch (e: any) {
                onInform(e?.message || 'Invalid input.', true)
              }
            }}
          />
        </VStack>
      )}

      {activeDialog?.type === 'advanced' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Advanced Settings" onOpenChange={open => { if (!open) onClose() }} />
          <TextInput
            type="password"
            label="Password protection"
            placeholder={invite?.hasPassword ? 'Leave unchanged or enter new' : 'Optional password'}
            value={advPw}
            onChange={setAdvPw}
          />
          {invite?.hasPassword && (
            <Switch label="Remove existing password" value={advClearPw} onChange={setAdvClearPw} />
          )}
          <Switch
            label="Require sender approval before download"
            value={advApproval}
            onChange={setAdvApproval}
          />
          <Switch
            label="One-time download link"
            value={advOneTime}
            onChange={setAdvOneTime}
          />
          <Switch
            label="Show connection verification code"
            value={advVerify}
            onChange={setAdvVerify}
          />
          <Selector
            label="Link expiration"
            value={advMinutes}
            onChange={v => { if (v) setAdvMinutes(v) }}
            options={[
              { value: '5', label: '5 minutes' },
              { value: '15', label: '15 minutes' },
              { value: '30', label: '30 minutes' },
              { value: '60', label: '1 hour' },
              { value: '120', label: '2 hours' }
            ]}
          />
          <HStack gap={2} wrap="wrap">
            <Button
              label="Apply settings"
              variant="primary"
              onClick={() => {
                onApplyHostSettings({
                  password: advPw,
                  clearPassword: advClearPw,
                  requireApproval: advApproval,
                  oneTime: advOneTime,
                  showVerify: advVerify,
                  minutes: Number(advMinutes) || 15
                })
                onClose()
              }}
            />
            <Button
              label="Invalidate link"
              variant="destructive"
              onClick={() => {
                onRevokeLink()
                onClose()
              }}
            />
          </HStack>
        </VStack>
      )}

      {activeDialog?.type === 'settings' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Settings" onOpenChange={open => { if (!open) onClose() }} />
          <TextInput label="Device name" value={setName} onChange={setSetName} />
          <Switch label="Keep local transfer history" value={setHistory} onChange={setSetHistory} />
          <Switch
            label="Remember verified devices"
            description="Optional: remembers verified device keys across transfers."
            value={setIdentity}
            onChange={setSetIdentity}
          />
          {Object.entries(getTrusted()).map(([id, entry]) => (
            <HStack key={id} hAlign="between" vAlign="center" gap={2}>
              <Text type="supporting" size="sm">
                {entry.name} ({new Date(entry.time).toLocaleString()})
              </Text>
              <Button
                label="Forget"
                variant="ghost"
                size="sm"
                onClick={() => { forgetTrusted(id); setVersion(v => v + 1) }}
              />
            </HStack>
          ))}
          <HStack gap={2} wrap="wrap">
            <Button
              label="Save settings"
              variant="primary"
              onClick={() => {
                if (!setName.trim()) return onInform('Enter a device name', true)
                onSavePrefs({ name: setName.trim(), history: setHistory, identity: setIdentity })
                onClose()
                onInform('Settings saved')
              }}
            />
            <Button label="Troubleshooting" variant="secondary" onClick={() => onOpenDialog({ type: 'diagnostics' })} />
          </HStack>
        </VStack>
      )}

      {activeDialog?.type === 'history' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Transfer history" onOpenChange={open => { if (!open) onClose() }} />
          <Text type="supporting" size="sm" color="secondary">
            Local metadata only. File contents are never stored here.
          </Text>
          {(() => {
            const items = getHistory()
            if (!items.length) {
              return <Text color="secondary">No records yet. Enable history in Settings.</Text>
            }
            return (
              <VStack gap={2}>
                {items.map((h, i) => (
                  <VStack key={`${h.at}-${i}`} gap={1}>
                    <Divider variant="subtle" />
                    <HStack hAlign="between" vAlign="center" gap={2}>
                      <Text type="supporting" size="sm">
                        {[h.name, formatBytes(h.size), h.direction, h.device, h.status].filter(Boolean).join(', ')}
                      </Text>
                      <Button
                        label="Remove"
                        variant="ghost"
                        size="sm"
                        onClick={() => { removeHistoryAt(i); setVersion(v => v + 1) }}
                      />
                    </HStack>
                  </VStack>
                ))}
                <Button
                  label="Clear history"
                  variant="destructive"
                  size="sm"
                  onClick={() => { clearHistory(); setVersion(v => v + 1) }}
                />
              </VStack>
            )
          })()}
        </VStack>
      )}

      {activeDialog?.type === 'help' && (
        <VStack gap={3} padding={4}>
          <DialogHeader title="Using Beam" onOpenChange={open => { if (!open) onClose() }} />
          <Text color="secondary">1. Select or drop files to generate a private sharing link and QR code.</Text>
          <Text color="secondary">2. Send the link to the recipient. Only people with the link can access your files.</Text>
          <Text color="secondary">3. The recipient clicks Download to transfer files directly between devices.</Text>
          <Text color="secondary">Connections recover automatically if interrupted.</Text>
          <HStack gap={2} wrap="wrap">
            <Link href="/features.html" isExternalLink>Features</Link>
            <Link href="/faq.html" isExternalLink>FAQ</Link>
            <Link href="/privacy.html" isExternalLink>Privacy</Link>
            <Button label="Troubleshooting" variant="secondary" onClick={() => onOpenDialog({ type: 'diagnostics' })} />
            {!!navigator.wakeLock && (
              <Button
                label={wakeLocked ? 'Release wake lock' : 'Keep screen awake'}
                variant="secondary"
                onClick={onToggleWake}
              />
            )}
          </HStack>
        </VStack>
      )}

      {activeDialog?.type === 'diagnostics' && (() => {
        const text = JSON.stringify(getDiagnostics(), null, 2)
        return (
          <VStack gap={3} padding={4}>
            <DialogHeader title="Troubleshooting" onOpenChange={open => { if (!open) onClose() }} />
            <pre className="beam-pre">{text}</pre>
            <HStack gap={2} wrap="wrap">
              <Button label="Copy info" variant="secondary" onClick={() => onCopy(text)} />
              <Button
                label="Test server"
                variant="secondary"
                onClick={async () => {
                  const t = performance.now()
                  const res = await fetch('/?probe=1', { cache: 'no-store' })
                  onInform(res.ok ? `Server responded in ${Math.round(performance.now() - t)} ms` : 'Server unavailable', !res.ok)
                }}
              />
            </HStack>
            <Text type="supporting" size="sm" color="secondary">
              Both devices must stay online to transfer files directly. Across restrictive networks, a TURN relay may be needed.
            </Text>
          </VStack>
        )
      })()}

      {activeDialog?.type === 'preview' && (() => {
        const item: ReceivedItem = activeDialog.item
        return (
          <VStack gap={3} padding={4}>
            <DialogHeader title={item.name} onOpenChange={open => { if (!open) onClose() }} />
            <div ref={previewBoxRef} className="beam-viewer">
              {item.previewTag === 'img' && (
                <img
                  src={item.url}
                  alt={item.name}
                  className={zoomed ? 'is-zoomed' : undefined}
                />
              )}
              {item.previewTag === 'video' && <video src={item.url} controls />}
              {item.previewTag === 'audio' && <audio src={item.url} controls />}
              {item.previewTag === 'iframe' && pdfUrl && (
                <iframe src={pdfUrl} sandbox="" title="Isolated PDF preview" />
              )}
            </div>
            <HStack gap={2} wrap="wrap">
              {item.previewTag === 'img' && (
                <Button label={zoomed ? 'Fit' : 'Zoom'} variant="secondary" onClick={() => setZoomed(z => !z)} />
              )}
              {typeof previewBoxRef.current?.requestFullscreen === 'function' && (
                <Button label="Full screen" variant="secondary" onClick={() => previewBoxRef.current?.requestFullscreen().catch(() => {})} />
              )}
            </HStack>
            <Text type="supporting" size="sm" color="secondary">
              If preview is unavailable, save a copy to view locally.
            </Text>
          </VStack>
        )
      })()}
    </Dialog>
  )
}
