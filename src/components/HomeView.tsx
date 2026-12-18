import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { FileInput } from '@astryxdesign/core/FileInput'
import { Banner } from '@astryxdesign/core/Banner'
import { Link } from '@astryxdesign/core/Link'
import { Icon } from '@astryxdesign/core/Icon'
import { Upload, FolderOpen, Download } from 'lucide-react'

interface HomeViewProps {
  unsupported: boolean
  onSelectFilesClick: () => void
  onSelectFolderClick: () => void
  onReceiveClick: () => void
  onFilesAdded: (files: File[]) => void
}

export function HomeView({
  unsupported,
  onSelectFilesClick,
  onSelectFolderClick,
  onReceiveClick,
  onFilesAdded
}: HomeViewProps) {
  return (
    <main id="home" className="beam-container beam-main">
      <VStack gap={6}>
        {unsupported && (
          <Banner
            status="warning"
            title="WebRTC and HTTPS required"
            description="Open Beam in a supported browser over HTTPS or localhost to share files directly."
            collapsible={false}
          />
        )}

        <VStack gap={2} className="beam-hero-copy">
          <Heading level={1} type="display-2" textWrap="balance">
            Share anything. Instantly.
          </Heading>
          <Text as="p" type="large" color="secondary">
            Send files directly between devices. No accounts. No installation.
          </Text>
        </VStack>

        <VStack gap={3} id="dropzone">
          <FileInput
            label="Select or drop files to share"
            isLabelHidden
            mode="dropzone"
            isMultiple
            maxFiles={100}
            isDisabled={unsupported}
            placeholder="Drop files here, or browse your device"
            description="Direct browser-to-browser encryption with no permanent server storage"
            value={null}
            onChange={files => {
              if (!files) return
              const list = Array.isArray(files) ? files : [files]
              if (list.length) onFilesAdded(list)
            }}
          />

          <HStack gap={2} wrap="wrap" vAlign="center">
            <Button
              label="Select Files"
              variant="primary"
              size="lg"
              icon={<Icon icon={Upload} />}
              isDisabled={unsupported}
              data-action="files"
              onClick={onSelectFilesClick}
            />
            <Button
              label="Select Folder"
              variant="secondary"
              size="lg"
              icon={<Icon icon={FolderOpen} />}
              isDisabled={unsupported}
              data-action="folders"
              onClick={onSelectFolderClick}
            />
            <Button
              label="Receive"
              variant="secondary"
              size="lg"
              icon={<Icon icon={Download} />}
              isDisabled={unsupported}
              data-action="receive"
              onClick={onReceiveClick}
            />
          </HStack>
        </VStack>

        <footer className="beam-footer">
          <HStack gap={2} hAlign="center" vAlign="center" wrap="wrap">
            <Text type="supporting" size="sm" color="secondary">
              Direct encrypted sharing
            </Text>
            <Link href="/privacy.html" isExternalLink size="sm">
              Privacy
            </Link>
          </HStack>
        </footer>
      </VStack>
    </main>
  )
}
