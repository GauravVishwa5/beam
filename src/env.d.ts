declare module '../network.js' {
  export function connect(options: Record<string, unknown>, emit: (event: string, payload?: any) => void): {
    approve: (id: string) => void
    reject: (id: string) => void
    revoke: () => void
    cancel: () => void
    updateSettings: (patch: Record<string, unknown>) => void
    submitPassword: (pw: string) => void
    retry: () => void
    disconnect: (id: string) => void
    close: () => void
  }
}

declare module '../transfer.js' {
  export function setup(
    channel: RTCDataChannel | null,
    root: HTMLElement | null,
    onReceived: (file: File & { kind?: string; path?: string; release?: () => void }, meta?: { restored?: boolean }) => void,
    onHistory: (entry: { name: string; size: number; direction: string; status: string }) => void,
    pc: RTCPeerConnection | null,
    options?: Record<string, unknown>
  ): {
    send: (files: File[]) => void
    close: () => void
    attach: (channel: RTCDataChannel | null, pc: RTCPeerConnection | null) => void
    suspend: (reason?: string) => void
    updateFiles: (files: File[]) => void
    restoreOffer: (metasOrState: unknown, batchId?: number) => void
    provideFiles: (files: File[]) => void
    restoreIncoming: (metasArg?: unknown, stateArg?: unknown) => Promise<void>
  }
}

declare module '../identity.js' {
  export function authenticate(
    peer: { pc: RTCPeerConnection; binding?: string },
    host: boolean,
    ready: (fingerprint: string) => void,
    failed: () => void
  ): void
}

declare const BeamLib: {
  sha256: any
  qr: {
    toCanvas: (canvas: HTMLCanvasElement, text: string, opts?: Record<string, unknown>) => Promise<void>
  }
  scan: (data: Uint8ClampedArray, width: number, height: number) => { data: string } | null
  zipSync: (entries: Record<string, Uint8Array>, opts?: Record<string, unknown>) => Uint8Array
}

interface Window {
  showSaveFilePicker?: (opts?: { suggestedName?: string }) => Promise<FileSystemFileHandle>
  showDirectoryPicker?: (opts?: { mode?: string }) => Promise<FileSystemDirectoryHandle>
}
