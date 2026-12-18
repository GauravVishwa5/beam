import { useState } from 'react'
import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Card } from '@astryxdesign/core/Card'
import { Button } from '@astryxdesign/core/Button'
import { TextInput } from '@astryxdesign/core/TextInput'
import { Banner } from '@astryxdesign/core/Banner'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Divider } from '@astryxdesign/core/Divider'
import { FileInput } from '@astryxdesign/core/FileInput'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Link } from '@astryxdesign/core/Link'
import { Icon } from '@astryxdesign/core/Icon'
import { Copy, Eye, Download, Archive, Lock, X } from 'lucide-react'
import type { ReceivedItem, TransferSnapshot } from '../types'
import { formatBytes } from '../useBeamSession'
import { TransferCard } from './TransferCard'

interface ReceiveViewProps {
  mode: 'send' | 'drop'
  statusText: string
  statusTone: 'neutral' | 'connected' | 'warn' | 'error'
  hostOnline: boolean
  passwordRequired: boolean
  passwordError: string
  reconnectFailed: boolean
  fatalError: string | null
  guestSnapshot: TransferSnapshot | null
  guestSas: string
  receivedItems: ReceivedItem[]
  onSubmitPassword: (pw: string) => void
  onRetryConnection: () => void
  onLeave: () => void
  onResetHome: () => void
  onDropFiles: (files: File[]) => void
  onSelectDropFilesClick: () => void
  onCopyText: (text: string) => void
  onPreviewItem: (item: ReceivedItem) => void
  onDismissItem: (id: string) => void
  onSaveZip: () => void
}

export function ReceiveView({
  mode,
  statusText,
  statusTone,
  hostOnline,
  passwordRequired,
  passwordError,
  reconnectFailed,
  fatalError,
  guestSnapshot,
  guestSas,
  receivedItems,
  onSubmitPassword,
  onRetryConnection,
  onLeave,
  onResetHome,
  onDropFiles,
  onSelectDropFilesClick,
  onCopyText,
  onPreviewItem,
  onDismissItem,
  onSaveZip
}: ReceiveViewProps) {
  const [pw, setPw] = useState('')
  const dotTone = statusTone === 'connected' ? 'success' : statusTone === 'warn' ? 'warning' : statusTone === 'error' ? 'error' : 'accent'

  return (
    <main id="workspace" className="beam-container beam-main">
      <VStack gap={4}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
          <Heading level={1}>Receive files</Heading>
          <Button label="Leave" variant="secondary" icon={<Icon icon={X} />} onClick={onLeave} />
        </HStack>

        <HStack gap={1.5} vAlign="center">
          <StatusDot variant={dotTone} label={statusText} />
          <Text weight="semibold" size="sm">{statusText}</Text>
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

        {!hostOnline && !fatalError && (
          <Banner
            status="warning"
            title="The sender is offline. Waiting for them to reconnect."
            description="The sender must be online to transfer files. Keep this tab open and your download will resume automatically."
            collapsible={false}
          />
        )}

        {passwordRequired && (
          <Card padding={4}>
            <VStack gap={3}>
              <Heading level={2}>Password required</Heading>
              <Text color="secondary">
                Enter the password provided by the sender to view and download files.
              </Text>
              <HStack gap={2} vAlign="end" wrap="wrap">
                <TextInput
                  type="password"
                  label="Sharing password"
                  value={pw}
                  onChange={setPw}
                  onEnter={() => pw && onSubmitPassword(pw)}
                  status={passwordError ? { type: 'error', message: passwordError } : undefined}
                  width={280}
                />
                <Button
                  label="Unlock files"
                  variant="primary"
                  icon={<Icon icon={Lock} />}
                  onClick={() => pw && onSubmitPassword(pw)}
                />
              </HStack>
            </VStack>
          </Card>
        )}

        {mode === 'drop' && !guestSnapshot && (
          <Card padding={4}>
            <VStack gap={3}>
              <Heading level={2}>Send files to requester</Heading>
              <FileInput
                label="Select or drop files to send"
                isLabelHidden
                mode="dropzone"
                isMultiple
                maxFiles={100}
                placeholder="Drop files here to send"
                value={null}
                onChange={files => {
                  if (!files) return
                  const list = Array.isArray(files) ? files : [files]
                  if (list.length) onDropFiles(list)
                }}
              />
              <Button label="Select Files" variant="primary" onClick={onSelectDropFilesClick} />
            </VStack>
          </Card>
        )}

        {guestSnapshot && <TransferCard snapshot={guestSnapshot} />}

        {receivedItems.length > 0 && (
          <Card padding={4}>
            <VStack gap={3}>
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <Heading level={2}>Received</Heading>
                <Button
                  label="Save all as ZIP"
                  variant="secondary"
                  size="sm"
                  icon={<Icon icon={Archive} />}
                  onClick={onSaveZip}
                />
              </HStack>

              {receivedItems.map(item => (
                <VStack key={item.id} gap={2}>
                  <Divider variant="subtle" />
                  <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                    <VStack gap={0.5}>
                      <Text weight="medium">{item.path}</Text>
                      <Text type="supporting" size="sm" color="secondary" hasTabularNumbers>
                        {formatBytes(item.size)}
                      </Text>
                    </VStack>
                    <HStack gap={2} wrap="wrap">
                      {item.textContent !== undefined && (
                        <Button
                          label="Copy"
                          variant="secondary"
                          size="sm"
                          icon={<Icon icon={Copy} />}
                          onClick={() => onCopyText(item.textContent!)}
                        />
                      )}
                      {item.linkHref && item.linkHost && (
                        <Link href={item.linkHref} isExternalLink>
                          Open {item.linkHost}
                        </Link>
                      )}
                      {item.previewTag && (
                        <Button
                          label="Preview"
                          variant="secondary"
                          size="sm"
                          icon={<Icon icon={Eye} />}
                          onClick={() => onPreviewItem(item)}
                        />
                      )}
                      <Button
                        label="Save a copy"
                        variant="secondary"
                        size="sm"
                        icon={<Icon icon={Download} />}
                        href={item.url}
                        download={item.name}
                      />
                      <Button
                        label="Dismiss"
                        variant="ghost"
                        size="sm"
                        onClick={() => onDismissItem(item.id)}
                      />
                    </HStack>
                  </HStack>
                  {item.textContent !== undefined && (
                    <pre className="beam-pre">{item.textContent}</pre>
                  )}
                </VStack>
              ))}
            </VStack>
          </Card>
        )}

        <Collapsible trigger={<Text type="supporting" size="sm">Connection details</Text>} defaultIsOpen={false}>
          <Text type="supporting" size="sm" color="secondary">
            {guestSas ? `Encrypted direct connection (Security code: ${guestSas})` : 'Encrypted direct peer-to-peer transfer.'}
          </Text>
        </Collapsible>
      </VStack>
    </main>
  )
}
