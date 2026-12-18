import { Card } from '@astryxdesign/core/Card'
import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Button } from '@astryxdesign/core/Button'
import { Collapsible } from '@astryxdesign/core/Collapsible'
import { Divider } from '@astryxdesign/core/Divider'
import { Icon } from '@astryxdesign/core/Icon'
import { Download, HardDrive, FolderDown, Pause, Play, X, RotateCcw } from 'lucide-react'
import type { TransferSnapshot } from '../types'
import { formatBytes } from '../useBeamSession'

interface TransferCardProps {
  snapshot: TransferSnapshot
}

export function TransferCard({ snapshot }: TransferCardProps) {
  const pending = !snapshot.started && !snapshot.ended
  const single = snapshot.rows.length === 1
  const primaryLabel = single ? 'Download' : 'Download All'
  const active = snapshot.started && !snapshot.ended && !snapshot.suspended && !snapshot.pausedLocal && !snapshot.pausedRemote
  const barVariant = snapshot.stateKind === 'completed'
    ? 'success'
    : snapshot.stateKind === 'failed'
      ? 'error'
      : snapshot.stateKind === 'suspended' || snapshot.pausedLocal || snapshot.pausedRemote
        ? 'warning'
        : 'accent'

  const speedLabel = active && snapshot.rateBytesPerSec > 0
    ? `${formatBytes(snapshot.rateBytesPerSec)}/s${snapshot.etaSeconds ? ` · ~${snapshot.etaSeconds} s left` : ''}`
    : ''

  return (
    <Card padding={4}>
      <VStack gap={3} className="transfer" data-active={active ? 'true' : undefined} data-ended={snapshot.ended ? '' : undefined}>
        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
          <Heading level={2}>{snapshot.ended ? 'Transfer summary' : snapshot.sending ? (pending ? 'Ready to send' : 'Sending files') : (pending ? 'Shared with you' : 'Receiving files')}</Heading>
          {(!pending || snapshot.sending) && <Text type="supporting" size="sm" weight="medium" color="accent" role="status">
            {snapshot.statusText}
          </Text>}
        </HStack>

        {!pending && <ProgressBar
          label={snapshot.sending ? 'Overall send progress' : 'Overall receive progress'}
          value={snapshot.doneBytes || (!snapshot.totalBytes && snapshot.stateKind === 'completed' ? 1 : 0)}
          max={snapshot.totalBytes || 1}
          hasValueLabel
          variant={barVariant}
          formatValueLabel={() => `${snapshot.percent}%`}
        />}

        <HStack hAlign="between" wrap="wrap" gap={2}>
          <Text type="supporting" size="sm" hasTabularNumbers>
            {pending ? `${snapshot.rows.length} ${single ? 'file' : 'files'} · ` : `${formatBytes(snapshot.doneBytes)} / `}{formatBytes(snapshot.totalBytes)}
          </Text>
          {speedLabel && (
            <Text type="supporting" size="sm" color="secondary" hasTabularNumbers>
              {speedLabel}
            </Text>
          )}
        </HStack>

        <VStack gap={1.5} className="beam-file-list">
          {snapshot.rows.map(row => (
            <VStack key={row.index} gap={1}>
              <Divider variant="subtle" />
              <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                <VStack gap={0.5}>
                  <Text weight="medium" size="sm">{row.meta.path}</Text>
                  <Text type="supporting" size="xsm" color="secondary" hasTabularNumbers>
                    {pending ? formatBytes(row.meta.size) : `${row.state} (${formatBytes(row.offset)} / ${formatBytes(row.meta.size)})`}
                  </Text>
                </VStack>
                {row.canSkip && (
                  <Button
                    label="Skip"
                    variant="ghost"
                    size="sm"
                    onClick={() => snapshot.actions.skip(row.index)}
                  />
                )}
              </HStack>
              {!pending && snapshot.rows.length > 1 && (
                <ProgressBar
                  label={row.meta.path}
                  isLabelHidden
                  value={row.state === 'Verified' ? (row.meta.size || 1) : row.offset}
                  max={row.meta.size || 1}
                  variant={row.state === 'Verified' ? 'success' : row.state === 'Failed' ? 'error' : 'accent'}
                />
              )}
            </VStack>
          ))}
        </VStack>

        {!snapshot.sending && snapshot.offered && !snapshot.started && !snapshot.ended && (
          <HStack gap={2} wrap="wrap">
            {snapshot.canAutoMemory ? (
              <>
                <Button
                  label={primaryLabel}
                  variant="primary"
                  size="lg"
                  icon={<Icon icon={Download} />}
                  onClick={snapshot.actions.acceptAuto}
                />
                {snapshot.canSaveFile && (
                  <Button
                    label="Save to disk…"
                    variant="secondary"
                    icon={<Icon icon={HardDrive} />}
                    onClick={snapshot.actions.acceptFile}
                  />
                )}
                {!snapshot.canSaveFile && snapshot.canSaveDir && (
                  <Button
                    label="Save to folder…"
                    variant="secondary"
                    icon={<Icon icon={FolderDown} />}
                    onClick={snapshot.actions.acceptDir}
                  />
                )}
              </>
            ) : snapshot.canLargeFile ? (
              <Button
                label={primaryLabel}
                variant="primary"
                size="lg"
                icon={<Icon icon={Download} />}
                onClick={snapshot.canSaveFile && (single && !snapshot.rows[0].meta.path.includes('/') || !snapshot.canSaveDir)
                  ? snapshot.actions.acceptFile
                  : snapshot.actions.acceptDir}
              />
            ) : (
              <VStack gap={2}>
                <Button label={primaryLabel} variant="primary" size="lg" isDisabled />
                <Text type="supporting" size="sm" color="secondary">
                  This file is larger than 64 MiB. Open this link in Chrome or Edge on desktop to save large files directly to disk.
                </Text>
              </VStack>
            )}
            <Button
              label="Decline"
              variant="secondary"
              onClick={snapshot.actions.decline}
            />
          </HStack>
        )}

        {snapshot.started && !snapshot.ended && !snapshot.waitingReselect && (
          <HStack gap={2} wrap="wrap">
            <Button
              label={snapshot.pausedLocal ? 'Resume' : 'Pause'}
              variant="secondary"
              icon={<Icon icon={snapshot.pausedLocal ? Play : Pause} />}
              onClick={snapshot.actions.togglePause}
            />
            <Button
              label="Cancel"
              variant="destructive"
              icon={<Icon icon={X} />}
              onClick={snapshot.actions.cancel}
            />
          </HStack>
        )}

        {snapshot.ended && (
          <HStack gap={2} wrap="wrap">
            {snapshot.hasRetryableFailed && (
              <Button
                label="Retry failed files"
                variant="primary"
                icon={<Icon icon={RotateCcw} />}
                onClick={snapshot.actions.retryFailed}
              />
            )}
            <Button
              label="Dismiss"
              variant="secondary"
              onClick={snapshot.actions.dismiss}
            />
          </HStack>
        )}

        {!pending && <Collapsible trigger={<Text type="supporting" size="sm">Transfer details</Text>} defaultIsOpen={false}>
          <Text type="supporting" size="sm" color="secondary" hasTabularNumbers>
            Average speed {formatBytes(snapshot.avgBytesPerSec)}/s
          </Text>
        </Collapsible>}
      </VStack>
    </Card>
  )
}
