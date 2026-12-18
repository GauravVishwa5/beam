import { TopNav } from '@astryxdesign/core/TopNav'
import { IconButton } from '@astryxdesign/core/IconButton'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { HStack } from '@astryxdesign/core/HStack'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Text } from '@astryxdesign/core/Text'
import {
  LayoutGrid,
  SunMoon,
  SlidersHorizontal,
  FolderOpen,
  Image,
  FileText,
  Link2,
  Clipboard,
  Inbox,
  History,
  HelpCircle
} from 'lucide-react'
import type { ActiveDialog, ThemePref } from '../types'

interface AppHeaderProps {
  statusText: string
  statusTone: 'neutral' | 'connected' | 'warn' | 'error'
  themePref: ThemePref
  onCycleTheme: () => void
  onOpenDialog: (d: ActiveDialog) => void
  onPickFolder: () => void
  onPickPhotos: () => void
  onOpenClipboard: () => void
  onStartDrop: () => void
}

const dotVariant = (tone: AppHeaderProps['statusTone']) =>
  tone === 'connected' ? 'success' : tone === 'warn' ? 'warning' : tone === 'error' ? 'error' : 'accent'

export function AppHeader({
  statusText,
  statusTone,
  themePref,
  onCycleTheme,
  onOpenDialog,
  onPickFolder,
  onPickPhotos,
  onOpenClipboard,
  onStartDrop
}: AppHeaderProps) {
  return (
    <header className="beam-container">
      <TopNav
        label="Beam navigation"
        heading={
          <HStack gap={2} vAlign="center">
            <span className="beam-brand">
              <svg viewBox="0 0 36 24" aria-hidden="true">
                <path d="M0 23 10 1h7L7 23zm10 0L20 1h7L17 23zm10 0L30 1h6L27 23z" />
              </svg>
              <Text weight="bold" size="xl">Beam</Text>
            </span>
          </HStack>
        }
        startContent={
          <HStack gap={1.5} vAlign="center" id="status" role="status">
            <StatusDot variant={dotVariant(statusTone)} label={statusText} />
            <Text type="supporting" size="sm" weight="medium">{statusText}</Text>
          </HStack>
        }
        endContent={
          <HStack gap={1} vAlign="center">
            <DropdownMenu
              alignment="end"
              renderTrigger={props => (
                <IconButton
                  label="More"
                  tooltip="More sharing options"
                  variant="ghost"
                  icon={<Icon icon={LayoutGrid} />}
                  data-action="more"
                  {...props}
                />
              )}
              items={[
                { label: 'Select Folder', icon: <Icon icon={FolderOpen} size="sm" />, onClick: onPickFolder },
                { label: 'Photos & Videos', icon: <Icon icon={Image} size="sm" />, onClick: onPickPhotos },
                { label: 'Share Text', icon: <Icon icon={FileText} size="sm" />, onClick: () => onOpenDialog({ type: 'editor', kind: 'text' }) },
                { label: 'Share Link', icon: <Icon icon={Link2} size="sm" />, onClick: () => onOpenDialog({ type: 'editor', kind: 'links' }) },
                { label: 'Clipboard', icon: <Icon icon={Clipboard} size="sm" />, onClick: onOpenClipboard },
                { label: 'Request Files', icon: <Icon icon={Inbox} size="sm" />, onClick: onStartDrop },
                { label: 'History', icon: <Icon icon={History} size="sm" />, onClick: () => onOpenDialog({ type: 'history' }) },
                { label: 'Help', icon: <Icon icon={HelpCircle} size="sm" />, onClick: () => onOpenDialog({ type: 'help' }) }
              ]}
            />
            <IconButton
              label={`Theme (${themePref})`}
              tooltip={`Theme: ${themePref}`}
              variant="ghost"
              icon={<Icon icon={SunMoon} />}
              data-action="theme"
              onClick={onCycleTheme}
            />
            <IconButton
              label="Settings"
              tooltip="Settings"
              variant="ghost"
              icon={<Icon icon={SlidersHorizontal} />}
              data-action="settings"
              onClick={() => onOpenDialog({ type: 'settings' })}
            />
          </HStack>
        }
      />
    </header>
  )
}
