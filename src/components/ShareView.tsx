import { useEffect, useRef, useState } from 'react'
import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Card } from '@astryxdesign/core/Card'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Banner } from '@astryxdesign/core/Banner'
import { Divider } from '@astryxdesign/core/Divider'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import {
  Copy,
  Share2,
  QrCode,
  Plus,
  ChevronDown,
  FolderOpen,
  Image,
  FileText,
  Link2,
  Clipboard,
  SlidersHorizontal,
  X,
  Trash2,
  Upload
} from 'lucide-react'
import type { ApprovalRequest, FileMeta, HostSettings, InviteInfo, PeerInfo } from '../types'
import { formatBytes, type TaggedFile } from '../useBeamSession'
import { TransferCard } from './TransferCard'

interface ShareViewProps {
  mode: 'send' | 'drop'
  statusText: string
  statusTone: 'neutral' | 'connected' | 'warn' | 'error'
  invite: InviteInfo | null
  linkRevoked: boolean
  selectedFiles: TaggedFile[]
  restoredMetas: FileMeta[]
  needsReselect: boolean
  hostSettings: HostSettings
  approvalRequests: ApprovalRequest[]
  hostPeers: PeerInfo[]
  reconnectFailed: boolean
  fatalError: string | null
  onCopyLink: (url: string) => void
  onAddMoreFiles: () => void
  onAddFolder: () => void
  onAddPhotos: () => void
  onShareText: () => void
  onShareLink: () => void
  onOpenClipboard: () => void
  onRemoveFile: (idx: number) => void
  onReselectFiles: () => void
  onOpenAdvanced: () => void
  onCancelSharing: () => void
  onRetryConnection: () => void
  onApprove: (id: string) => void
  onReject: (id: string) => void
  onResetHome: () => void
}

export function ShareView({
  mode,
  statusText,
  statusTone,
  invite,
  linkRevoked,
  selectedFiles,
  restoredMetas,
  needsReselect,
  hostSettings,
  approvalRequests,
  hostPeers,
  reconnectFailed,
  fatalError,
  onCopyLink,
  onAddMoreFiles,
  onAddFolder,
  onAddPhotos,
  onShareText,
  onShareLink,
  onOpenClipboard,
  onRemoveFile,
  onReselectFiles,
  onOpenAdvanced,
  onCancelSharing,
  onRetryConnection,
  onApprove,
  onReject,
  onResetHome
}: ShareViewProps) {
  const [qrVisible, setQrVisible] = useState(() => !window.matchMedia("(max-width: 640px)").matches)
  const [qrDataUrl, setQrDataUrl] = useState<string>('')
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null)

  const shareUrl = invite?.token ? `${location.origin}/#${invite.token}` : ''

  useEffect(() => {
    if (linkRevoked || !shareUrl || !qrCanvasRef.current || !qrVisible) return
    let active = true
    BeamLib.qr.toCanvas(qrCanvasRef.current, shareUrl, { width: 224, margin: 2 }).then(() => {
      if (active && qrCanvasRef.current) setQrDataUrl(qrCanvasRef.current.toDataURL())
    }).catch(() => {})
    return () => { active = false }
  }, [shareUrl, qrVisible, linkRevoked])

  const displayFiles: FileMeta[] = selectedFiles.length
    ? selectedFiles.map(f => ({
        name: f.name,
        path: f.path || f.webkitRelativePath || f.name,
        size: f.size,
        type: f.type || '',
        kind: f.kind || 'file'
      }))
    : restoredMetas

  const totalSize = displayFiles.reduce((n, f) => n + f.size, 0)
  const transferLocked = hostPeers.some(p => p.transferStarted)
  const dotTone = statusTone === 'connected' ? 'success' : statusTone === 'warn' ? 'warning' : statusTone === 'error' ? 'error' : 'accent'

  return (
    <main id="workspace" className="beam-container beam-main">
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
          <Heading level={1}>{mode === 'drop' ? 'Request files' : 'Share files'}</Heading>
          <Button
            label="Cancel Sharing"
            variant="ghost"
            icon={<Icon icon={X} />}
            onClick={onCancelSharing}
          />
        </HStack>

        {fatalError && (
          <Banner
            status="error"
            title={fatalError}
            collapsible={false}
            endContent={<Button label="Back to Home" variant="primary" onClick={onResetHome} />}
          />
        )}

        {reconnectFailed && (
          <Banner
            status="warning"
            title="Connection lost"
            description="Check your internet connection and retry."
            collapsible={false}
            endContent={<Button label="Retry" variant="primary" onClick={onRetryConnection} />}
          />
        )}

        {needsReselect && (
          <Banner
            status="warning"
            title="Select your original files again"
            description="Your link is still active. Select the same files to continue sharing."
            collapsible={false}
            endContent={
              <Button
                label="Reselect files"
                variant="primary"
                icon={<Icon icon={Upload} />}
                onClick={onReselectFiles}
              />
            }
          />
        )}

        {approvalRequests.map(req => (
          <Banner
            key={req.id}
            status="info"
            title={`${req.name} (${req.type}) wants to download`}
            collapsible={false}
            endContent={
              <HStack gap={2}>
                <Button label="Approve" variant="primary" size="sm" onClick={() => onApprove(req.id)} />
                <Button label="Decline" variant="secondary" size="sm" onClick={() => onReject(req.id)} />
              </HStack>
            }
          />
        ))}

        <Card padding={5}>
          <div className={qrVisible && !linkRevoked ? 'beam-share-grid' : undefined}>
            {qrVisible && !linkRevoked && (
              <VStack gap={2} hAlign="center">
                <div className="beam-qr-box">
                  <canvas
                    ref={qrCanvasRef}
                    className="qr beam-qr-canvas"
                    aria-label="Sharing link QR code"
                  />
                </div>
                {invite?.code && (
                  <Text type="supporting" size="sm" hasTabularNumbers>
                    Code: {invite.code.slice(0, 3)} {invite.code.slice(3)}
                  </Text>
                )}
                {qrDataUrl && (
                  <a className="beam-download" href={qrDataUrl} download="Beam-QR.png">Download QR</a>
                )}
              </VStack>
            )}

            <VStack gap={3}>
              <Heading level={2}>{mode === 'drop' ? 'Your request link' : 'Your sharing link'}</Heading>
              <Text as="p" color="secondary" size="sm">Send this link privately. Keep this tab open until the transfer finishes.</Text>
              <HStack gap={1.5} vAlign="center">
                <StatusDot variant={dotTone} label={statusText} />
                <Text weight="semibold" size="sm">{statusText}</Text>
              </HStack>

              <div className="beam-link-row">
                <TextInput
                  label="Sharing link"
                  isLabelHidden
                  isReadOnly
                  value={linkRevoked ? 'Sharing link revoked' : shareUrl || 'Creating link…'}
                />
                <HStack gap={2}>
                  <Button
                    label="Copy Link"
                    variant="primary"
                    icon={<Icon icon={Copy} />}
                    isDisabled={!shareUrl || linkRevoked}
                    onClick={() => shareUrl && onCopyLink(shareUrl)}
                  />
                  {typeof navigator.share === 'function' && (
                    <Button
                      label="Share"
                      variant="secondary"
                      icon={<Icon icon={Share2} />}
                      isDisabled={!shareUrl || linkRevoked}
                      onClick={() => navigator.share({ title: 'Beam files', url: shareUrl }).catch(() => {})}
                    />
                  )}
                </HStack>
              </div>

              {mode === 'send' ? (
                <VStack gap={2}>
                  <Text weight="semibold" size="sm" hasTabularNumbers>
                    {displayFiles.length} {displayFiles.length === 1 ? 'file' : 'files'} ({formatBytes(totalSize)})
                  </Text>
                  <VStack gap={1} className="beam-file-list">
                    {displayFiles.map((file, idx) => (
                      <VStack key={`${file.path}-${idx}`} gap={1}>
                        <Divider variant="subtle" />
                        <HStack hAlign="between" vAlign="center" gap={2}>
                          <VStack gap={0.5}>
                            <Text weight="medium" size="sm">{file.path}</Text>
                            <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                              {formatBytes(file.size)}
                            </Text>
                          </VStack>
                          {!transferLocked && !needsReselect && selectedFiles.length > 0 && (
                            <Button
                              label="Remove"
                              variant="ghost"
                              size="sm"
                              icon={<Icon icon={Trash2} size="sm" />}
                              onClick={() => onRemoveFile(idx)}
                            />
                          )}
                        </HStack>
                      </VStack>
                    ))}
                  </VStack>
                </VStack>
              ) : (
                <Text color="secondary">
                  Share this link with someone to receive their files directly on this device.
                </Text>
              )}

              <HStack gap={2} wrap="wrap">
                {mode === 'send' && !transferLocked && !needsReselect && (
                  <>
                    <Button
                      label="Add files"
                      variant="secondary"
                      icon={<Icon icon={Plus} />}
                      onClick={onAddMoreFiles}
                    />
                    <DropdownMenu
                      alignment="start"
                      renderTrigger={props => (
                        <Button
                          label="More options"
                          variant="secondary"
                          endContent={<Icon icon={ChevronDown} size="sm" />}
                          data-action="add-more"
                          {...props}
                        />
                      )}
                      items={[
                        { label: 'Select Folder', icon: <Icon icon={FolderOpen} size="sm" />, onClick: onAddFolder },
                        { label: 'Photos & Videos', icon: <Icon icon={Image} size="sm" />, onClick: onAddPhotos },
                        { label: 'Share Text', icon: <Icon icon={FileText} size="sm" />, onClick: onShareText },
                        { label: 'Share Link', icon: <Icon icon={Link2} size="sm" />, onClick: onShareLink },
                        { label: 'Clipboard', icon: <Icon icon={Clipboard} size="sm" />, onClick: onOpenClipboard }
                      ]}
                    />
                  </>
                )}
                <Button
                  label={qrVisible ? 'Hide QR' : 'QR & code'}
                  isDisabled={linkRevoked || !shareUrl}
                  variant="ghost"
                  icon={<Icon icon={QrCode} />}
                  onClick={() => setQrVisible(v => !v)}
                />
                <Button
                  label="Advanced Settings"
                  variant="ghost"
                  icon={<Icon icon={SlidersHorizontal} />}
                  onClick={onOpenAdvanced}
                />
              </HStack>

              {hostSettings.showVerify && hostPeers.some(p => p.sas) && (
                <VStack gap={1}>
                  {hostPeers.filter(p => p.sas).map(p => (
                    <Banner
                      key={p.id}
                      status="info"
                      title={`Security verification (${p.name}): ${p.sas}`}
                      collapsible={false}
                    />
                  ))}
                </VStack>
              )}
            </VStack>
          </div>
        </Card>

        {hostPeers.map(peer => (
          peer.snapshot ? <TransferCard key={peer.id} snapshot={peer.snapshot} /> : null
        ))}
      </VStack>
    </main>
  )
}
