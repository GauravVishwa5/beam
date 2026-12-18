import { VStack } from '@astryxdesign/core/VStack'
import { HStack } from '@astryxdesign/core/HStack'
import { Heading } from '@astryxdesign/core/Heading'
import { Text } from '@astryxdesign/core/Text'
import { Button } from '@astryxdesign/core/Button'
import { Flight } from './Flight'
import { Banner } from '@astryxdesign/core/Banner'
import { Link } from '@astryxdesign/core/Link'
import { Icon } from '@astryxdesign/core/Icon'
import {
  Upload,
  LockKeyhole,
  FolderOpen,
  Image,
  FileText,
  Link2,
  Clipboard,
  Download
} from 'lucide-react'

interface HomeViewProps {
  unsupported: boolean
  onSelectFilesClick: () => void
  onSelectFolderClick: () => void
  onSelectPhotosClick: () => void
  onShareTextClick: () => void
  onShareLinkClick: () => void
  onClipboardClick: () => void
  onReceiveClick: () => void
}

export function HomeView({
  unsupported,
  onSelectFilesClick,
  onSelectFolderClick,
  onSelectPhotosClick,
  onShareTextClick,
  onShareLinkClick,
  onClipboardClick,
  onReceiveClick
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

        <VStack gap={3} hAlign="center" className="beam-hero-copy">
          <Heading level={1} type="display-2" textWrap="balance">
            Share anything. <em>Instantly.</em>
          </Heading>
          <Text as="p" type="large" color="secondary">
            Send files directly between devices. No sign-up or installation.
          </Text>
        </VStack>

        <VStack gap={4} hAlign="center" id="dropzone">
          <Flight />
          <Heading level={2}>Drop files here</Heading>
          <HStack gap={2} hAlign="center" className="beam-primary" vAlign="center">
            <Button
              label="Select Files"
              variant="primary"
              size="lg"
              icon={<Icon icon={Upload} />}
              isDisabled={unsupported}
              data-action="files"
              onClick={onSelectFilesClick}
            />
            <Button label="Receive" variant="secondary" size="lg" icon={<Icon icon={Download} />}
              isDisabled={unsupported} data-action="receive" onClick={onReceiveClick} />
          </HStack>
          <HStack gap={1.5} vAlign="center" className="beam-assurance">
            <Icon icon={LockKeyhole} size="sm" />
            <Text type="supporting" size="sm" color="secondary">Encrypted in transit</Text>
          </HStack>
        </VStack>

        <VStack gap={1} hAlign="center">
          <HStack gap={1} wrap="wrap" hAlign="center" className="beam-shortcuts">
            <Button
              label="Folder"
              variant="ghost"
              size="lg"
              icon={<Icon icon={FolderOpen} />}
              isDisabled={unsupported}
              data-action="folders"
              onClick={onSelectFolderClick}
            />
            <Button
              label="Photos"
              variant="ghost"
              size="lg"
              icon={<Icon icon={Image} />}
              isDisabled={unsupported}
              data-action="photos"
              onClick={onSelectPhotosClick}
            />
            <Button
              label="Text"
              variant="ghost"
              size="lg"
              icon={<Icon icon={FileText} />}
              isDisabled={unsupported}
              data-action="share-text"
              onClick={onShareTextClick}
            />
            <Button
              label="Link"
              variant="ghost"
              size="lg"
              icon={<Icon icon={Link2} />}
              isDisabled={unsupported}
              data-action="share-link"
              onClick={onShareLinkClick}
            />
            <Button
              label="Clipboard"
              variant="ghost"
              size="lg"
              icon={<Icon icon={Clipboard} />}
              isDisabled={unsupported}
              data-action="clipboard"
              onClick={onClipboardClick}
            />
          </HStack>
        </VStack>

        <footer className="beam-footer">
          <VStack gap={1} hAlign="center">
            <HStack gap={2} hAlign="center" vAlign="center" wrap="wrap">

              <Link href="/features.html" isExternalLink size="sm">
                Features
              </Link>
              <Link href="/faq.html" isExternalLink size="sm">
                FAQ
              </Link>
              <Link href="/privacy.html" isExternalLink size="sm">
                Privacy
              </Link>
            </HStack>
            <HStack gap={2} hAlign="center" vAlign="center" wrap="wrap">
              <Text type="supporting" size="sm" color="secondary">
                © 2026 Gaurav Vishwakarma
              </Text>
              <Link
                href="https://www.linkedin.com/in/gaurav-vishwakarma-678794262/"
                isExternalLink
                size="sm"
              >
                LinkedIn
              </Link>
            </HStack>
          </VStack>
        </footer>
      </VStack>
    </main>
  )
}
