import { useEffect, useRef, useState } from 'react'
import { Theme } from '@astryxdesign/core/theme'
import { ToastViewport } from '@astryxdesign/core/Toast'
import { Heading } from '@astryxdesign/core/Heading'
import { beamTheme } from './themes/beam'
import { useBeamSession } from './useBeamSession'
import { AppHeader } from './components/AppHeader'
import { HomeView } from './components/HomeView'
import { ShareView } from './components/ShareView'
import { ReceiveView } from './components/ReceiveView'
import { Dialogs } from './components/Dialogs'
import type { ThemePref } from './types'

const THEME_CYCLE: ThemePref[] = ['system', 'light', 'dark']

function BeamShell({ onThemeChange }: { onThemeChange: (mode: ThemePref) => void }) {
  const beam = useBeamSession()

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const pickerModeRef = useRef<'add' | 'reselect' | 'guest-drop'>('add')

  useEffect(() => {
    onThemeChange(beam.prefs.theme)
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    const syncHtmlTheme = () => {
      const resolved = beam.prefs.theme === 'system'
        ? (scheme.matches ? 'dark' : 'light')
        : beam.prefs.theme
      document.documentElement.dataset.theme = resolved
    }
    syncHtmlTheme()
    scheme.addEventListener('change', syncHtmlTheme)
    return () => scheme.removeEventListener('change', syncHtmlTheme)
  }, [beam.prefs.theme, onThemeChange])

  const openPicker = (kind: 'files' | 'folders' | 'photos', mode: 'add' | 'reselect' | 'guest-drop' = 'add') => {
    const el = fileInputRef.current
    if (!el) return
    if (kind === 'folders' && !('webkitdirectory' in el)) {
      return beam.inform('Folder selection unavailable in this browser. Select files instead.', true)
    }
    pickerModeRef.current = mode
    el.value = ''
    el.accept = kind === 'photos' ? 'image/*,video/*' : ''
    el.toggleAttribute('webkitdirectory', kind === 'folders')
    el.click()
  }

  const cycleTheme = () => {
    const idx = THEME_CYCLE.indexOf(beam.prefs.theme)
    const next = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length]
    beam.updatePrefs({ theme: next })
    onThemeChange(next)
    beam.inform(`Theme: ${next}`)
  }

  const openClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText()
      beam.setActiveDialog({ type: 'editor', kind: 'text', initialValue: clip })
    } catch {
      beam.setActiveDialog({ type: 'editor', kind: 'text' })
    }
  }

  return (
    <div className="beam-app">
      <AppHeader
        statusText={beam.statusText}
        statusTone={beam.statusTone}
        themePref={beam.prefs.theme}
        onCycleTheme={cycleTheme}
        onOpenDialog={beam.setActiveDialog}
        onStartDrop={beam.startDropHost}
      />

      {beam.role === 'idle' && (
        <HomeView
          unsupported={beam.unsupported}
          onSelectFilesClick={() => openPicker('files')}
          onSelectFolderClick={() => openPicker('folders')}
          onSelectPhotosClick={() => openPicker('photos')}
          onShareTextClick={() => beam.setActiveDialog({ type: 'editor', kind: 'text' })}
          onShareLinkClick={() => beam.setActiveDialog({ type: 'editor', kind: 'links' })}
          onClipboardClick={openClipboard}
          onReceiveClick={() => beam.setActiveDialog({ type: 'receive' })}
          onFilesAdded={beam.addSenderFiles}
        />
      )}

      {beam.role === 'host' && (
        <ShareView
          mode={beam.mode}
          statusText={beam.statusText}
          statusTone={beam.statusTone}
          invite={beam.invite}
          linkRevoked={beam.linkRevoked}
          selectedFiles={beam.selectedFiles}
          restoredMetas={beam.restoredMetas}
          needsReselect={beam.needsReselect}
          hostSettings={beam.hostSettings}
          approvalRequests={beam.approvalRequests}
          hostPeers={beam.hostPeers}
          reconnectFailed={beam.reconnectFailed}
          fatalError={beam.fatalError}
          onCopyLink={url => beam.copyText(url, 'Link copied')}
          onAddMoreFiles={() => openPicker('files')}
          onAddFolder={() => openPicker('folders')}
          onAddPhotos={() => openPicker('photos')}
          onShareText={() => beam.setActiveDialog({ type: 'editor', kind: 'text' })}
          onShareLink={() => beam.setActiveDialog({ type: 'editor', kind: 'links' })}
          onOpenClipboard={openClipboard}
          onRemoveFile={beam.removeSenderFile}
          onReselectFiles={() => openPicker('files', 'reselect')}
          onOpenAdvanced={() => beam.setActiveDialog({ type: 'advanced' })}
          onCancelSharing={() => beam.cancelSharing(true)}
          onRetryConnection={beam.retryConnection}
          onApprove={beam.approveRequest}
          onReject={beam.rejectRequest}
          onResetHome={() => beam.cancelSharing(false)}
        />
      )}

      {beam.role === 'guest' && (
        <ReceiveView
          mode={beam.mode}
          statusText={beam.statusText}
          statusTone={beam.statusTone}
          hostOnline={beam.guestHostOnline}
          passwordRequired={beam.passwordRequired}
          passwordError={beam.passwordError}
          reconnectFailed={beam.reconnectFailed}
          fatalError={beam.fatalError}
          guestSnapshot={beam.guestSnapshot}
          guestSas={beam.guestSas}
          receivedItems={beam.receivedItems}
          onSubmitPassword={beam.submitGuestPassword}
          onRetryConnection={beam.retryConnection}
          onLeave={beam.leaveGuestSession}
          onResetHome={beam.leaveGuestSession}
          onDropFiles={beam.addSenderFiles}
          onSelectDropFilesClick={() => openPicker('files', 'guest-drop')}
          onCopyText={t => beam.copyText(t)}
          onPreviewItem={item => beam.setActiveDialog({ type: 'preview', item })}
          onDismissItem={beam.dismissReceivedItem}
          onSaveZip={beam.saveAllAsZip}
        />
      )}

      <Dialogs
        activeDialog={beam.activeDialog}
        onClose={() => beam.setActiveDialog(null)}
        onOpenDialog={beam.setActiveDialog}
        prefs={beam.prefs}
        onSavePrefs={beam.updatePrefs}
        invite={beam.invite}
        hostSettings={beam.hostSettings}
        onApplyHostSettings={beam.applyHostSettings}
        onRevokeLink={beam.revokeHostLink}
        onJoinCodeOrLink={opts => beam.startGuestSession(opts)}
        onShareTextOrLink={beam.shareTextOrLink}
        onInform={beam.inform}
        onCopy={v => beam.copyText(v)}
        wakeLocked={beam.wakeLocked}
        onToggleWake={beam.toggleWakeLock}
        getHistory={beam.getHistory}
        clearHistory={beam.clearHistory}
        removeHistoryAt={beam.removeHistoryAt}
        getTrusted={beam.getTrusted}
        forgetTrusted={beam.forgetTrusted}
        getDiagnostics={beam.getDiagnostics}
      />

      {beam.isDragging && (
        <div className="beam-drag-overlay" aria-hidden="true">
          <Heading level={2}>Drop files here</Heading>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        aria-hidden="true"
        onChange={e => {
          const list = e.target.files ? [...e.target.files] : []
          if (!list.length) return
          const m = pickerModeRef.current
          pickerModeRef.current = 'add'
          if (m === 'reselect') beam.handleReselectFiles(list)
          else beam.addSenderFiles(list)
        }}
      />
    </div>
  )
}

export function App() {
  const [themeMode, setThemeMode] = useState<ThemePref>(() => {
    try {
      const raw = localStorage.getItem('beam:settings')
      return raw ? (JSON.parse(raw).theme || 'system') : 'system'
    } catch {
      return 'system'
    }
  })

  return (
    <Theme theme={beamTheme} mode={themeMode}>
      <ToastViewport />
      <BeamShell onThemeChange={setThemeMode} />
    </Theme>
  )
}
