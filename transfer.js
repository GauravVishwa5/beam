const MiB = 1048576, cap = 64 * MiB, windowBytes = 2 * MiB, CHECKPOINT = 256 * 1024
let reserved = 0

function check(ok) {
  if (!ok) throw Error('Invalid transfer message or unsupported file metadata.')
}

function validate({ name, path, size, type, kind }) {
  check(typeof path === 'string' && path.length <= 800 && typeof name === 'string' &&
    typeof type === 'string' && type.length <= 128 && ['file', 'text', 'link'].includes(kind) &&
    Number.isSafeInteger(size) && size >= 0 && size <= 2 ** 44)
  const parts = path.split('/')
  check(parts.length <= 32 && parts.at(-1) === name)
  for (const part of parts) check(part && part.length <= 240 &&
    !/[\\:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))
}

function node(parent, tag, label = '') {
  const el = document.createElement(tag)
  el.textContent = label
  parent.append(el)
  return el
}

function button(parent, label, handler, cls = '') {
  const b = node(parent, 'button', label)
  b.type = 'button'
  if (cls) b.className = cls
  b.onclick = handler
  return b
}

const bytes = n => n < 1024 ? n + ' B' : n < MiB ? (n / 1024).toFixed(1) + ' KiB' : (n / MiB).toFixed(2) + ' MiB'
const hex = a => Array.from(a, x => x.toString(16).padStart(2, '0')).join('')

function digest(meta) {
  return BeamLib.sha256.create().update(new TextEncoder().encode(JSON.stringify(meta)))
}

async function destination(batch, file) {
  if (batch.handle) return batch.handle.createWritable()
  if (!batch.dir) return null
  let dir = batch.dir
  for (const part of file.path.split('/').slice(0, -1))
    dir = await dir.getDirectoryHandle(part, { create: true })
  // Never intentionally replace an existing file during a batch write.
  for (let i = 0; i < 1000; i++) {
    const name = i ? i + '-' + file.name : file.name
    try { await dir.getFileHandle(name) }
    catch (e) {
      if (e.name === 'NotFoundError') return (await dir.getFileHandle(name, { create: true })).createWritable()
      if (e.name !== 'TypeMismatchError') throw e
    }
  }
  throw Error('Too many matching filenames')
}

async function getOpfsDir() {
  if (!navigator.storage?.getDirectory) return null
  const rootDir = await navigator.storage.getDirectory()
  return rootDir.getDirectoryHandle('beam-staging', { create: true })
}

function safeKey(s) {
  return String(s || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'anon'
}

export function setup(initialChannel, root, onReceived, onHistory, initialPc, options = {}) {
  const sessionKey = options?.sessionKey || ''
  const headless = !!options?.headless
  let channel = null, pc = null, ac = null
  let chunk = 16384 - 16
  let outgoing = null, incoming = null, closed = false, suspended = false
  let queued = 0, pending = Promise.resolve()
  let period = performance.now(), offers = 0, messages = 0

  function stubEl() {
    return {
      textContent: '',
      className: '',
      role: '',
      max: 1,
      value: 0,
      hidden: false,
      disabled: false,
      classList: { toggle() {}, remove() {}, add() {} },
      setAttribute() {},
      replaceChildren() {},
      remove() {}
    }
  }
  const makeNode = (parent, tag, label = '') => headless ? stubEl() : node(parent, tag, label)
  const makeButton = (parent, label, handler, cls = '') => headless ? stubEl() : button(parent, label, handler, cls)

  function emitSnapshot(b) {
    if (!options?.onSnapshot) return
    if (!b || b.dismissed) {
      try { options.onSnapshot(null) } catch {}
      return
    }
    const done = b.rows.reduce((n, r) => n + r.offset, 0)
    const max = b.total || 1
    const val = done || (!b.total && b.rows.length > 0 && b.rows.every(r => r.state === 'Verified') ? 1 : 0)
    const pct = Math.floor(val / max * 100)
    const active = b.started && !b.ended && !suspended && !b.local && !b.remote
    const eta = active && b.rate > 0 && done < b.total ? Math.ceil((b.total - done) / b.rate) : 0
    const now = performance.now()
    const elapsedBytes = Math.max(0, done - (b.resumedFrom || 0))
    const avg = Math.round(elapsedBytes * 1000 / Math.max(1, now - b.start))
    const single = b.rows.length === 1
    const simpleSingle = single && !b.rows[0].meta.path.includes('/')
    const canSaveFile = !!(simpleSingle && typeof window !== 'undefined' && window.showSaveFilePicker)
    const canSaveDir = !!(typeof window !== 'undefined' && window.showDirectoryPicker)
    const canAutoMemory = b.total <= cap
    const canLargeFile = !canAutoMemory && !!((single && typeof window !== 'undefined' && window.showSaveFilePicker && (simpleSingle || !window.showDirectoryPicker)) || canSaveDir)
    try {
      options.onSnapshot({
        id: b.id,
        sending: b.sending,
        started: !!b.started,
        ended: !!b.ended,
        offered: !!b.offered,
        waitingReselect: !!b.waitingReselect,
        suspended,
        pausedLocal: !!b.local,
        pausedRemote: !!b.remote,
        statusText: b.status?.textContent || '',
        stateKind: b.stateKind || (b.sending ? 'waiting' : 'ready'),
        totalBytes: b.total,
        doneBytes: done,
        percent: pct,
        rateBytesPerSec: active ? b.rate : 0,
        avgBytesPerSec: avg,
        etaSeconds: eta,
        canAutoMemory,
        canSaveFile,
        canSaveDir,
        canLargeFile,
        oversizedUnsupported: !canAutoMemory && !canLargeFile,
        hasRetryableFailed: !!(b.sending && b.ended && !closed && b.rows.some(r => r.state === 'Failed' && r.file)),
        rows: b.rows.map((r, index) => ({
          index,
          meta: r.meta,
          state: r.state,
          offset: r.offset,
          finished: !!r.finished,
          canSkip: !!(r.file && !r.finished && r.state === 'Queued')
        })),
        actions: {
          acceptAuto: () => b.acceptMethod?.('auto'),
          acceptFile: () => b.acceptMethod?.('file'),
          acceptDir: () => b.acceptMethod?.('dir'),
          decline: () => end(b, 'Cancelled'),
          togglePause: () => {
            if (!b.started || b.ended) return
            b.local = !b.local
            status(b)
            emit(b, 'pause', b.local)
            refresh(b, true)
            if (b.sending) pump(b).catch(close)
          },
          cancel: () => end(b, 'Cancelled'),
          skip: idx => {
            const r = b.rows[idx]
            if (!r || !r.file || r.state !== 'Queued' || !alive(b)) return
            finishRow(b, r, 'Cancelled')
            emit(b, 'skip', idx)
          },
          retryFailed: () => {
            const failed = b.rows.filter(r => r.state === 'Failed')
            if (!failed.length || closed || !failed.every(r => r.file)) return
            if (outgoing) {
              b.status.textContent = 'Finish the current queue before retrying.'
              emitSnapshot(b)
              return
            }
            send(failed.map(r => r.file))
          },
          dismiss: () => {
            b.dismissed = true
            cleanupOpfs(b).catch(() => {})
            if (!headless) b.view.remove()
            emitSnapshot(null)
          }
        }
      })
    } catch {}
  }

  function notifyState(b, state, extra = {}) {
    if (b) b.stateKind = state
    emitSnapshot(b)
    try {
      options?.onStateChange?.({
        id: b?.id ?? null,
        direction: b ? (b.sending ? 'send' : 'receive') : 'idle',
        state,
        status: b?.status?.textContent || state,
        started: !!b?.started,
        ended: !!b?.ended,
        suspended,
        waitingReselect: !!b?.waitingReselect,
        paused: !!(b?.local || b?.remote),
        ...extra
      })
    } catch {}
  }

  function txKey(sending) {
    if (!sessionKey) return null
    return (sending ? 'beam:tx-out:' : 'beam:tx:') + sessionKey
  }

  function saveCheckpoint(b, currentIndex, offset) {
    const key = txKey(b.sending)
    if (!key) return
    try {
      if (b.sending) {
        sessionStorage.setItem(key, JSON.stringify({
          batchId: b.id,
          files: b.rows.map(r => r.meta)
        }))
      } else {
        const completedIndices = []
        for (let i = 0; i < b.rows.length; i++) {
          if (b.rows[i].state === 'Verified') completedIndices.push(i)
        }
        sessionStorage.setItem(key, JSON.stringify({
          batchId: b.id,
          files: b.rows.map(r => r.meta),
          completedIndices,
          currentIndex,
          offset
        }))
      }
    } catch {}
  }

  function clearCheckpoint(b) {
    const key = txKey(b.sending)
    if (!key) return
    try { sessionStorage.removeItem(key) } catch {}
  }

  function opfsName(b, idx) {
    return `${safeKey(sessionKey)}_${b.id}_${idx}`
  }

  async function openOpfsFile(b, idx) {
    try {
      const dir = b.opfsDir ??= await getOpfsDir()
      if (!dir) return null
      const name = opfsName(b, idx)
      const handle = await dir.getFileHandle(name, { create: true })
      if (typeof handle.createWritable !== 'function') return null
      b.opfsKeys.add(name)
      return handle
    } catch {
      return null
    }
  }

  async function cleanupOpfs(b) {
    if (!b.opfsDir || !b.opfsKeys?.size) return
    const keys = [...b.opfsKeys]
    b.opfsKeys.clear()
    for (const name of keys) {
      try { await b.opfsDir.removeEntry(name) } catch {}
    }
  }

  function emit(b, op, value) {
    if (closed || suspended || !channel) return
    if (channel.bufferedAmount > 4 * MiB) return close()
    if (channel.readyState !== 'open') return suspend('Connection interrupted. Reconnecting…')
    channel.send(JSON.stringify({ op, id: b.id, to: b.sending ? 'in' : 'out', value }))
  }

  function alive(b) {
    return !closed && b === (b.sending ? outgoing : incoming)
  }

  function canSend(b) {
    return alive(b) && !suspended && channel?.readyState === 'open'
  }

  function refresh(b, force = false) {
    const now = performance.now()
    if (!force && now - b.draw < 150) return
    b.draw = now
    const count = s => b.rows.filter(r => r.state === s).length
    const done = b.rows.reduce((n, r) => n + r.offset, 0)
    if (suspended || b.local || b.remote || b.ended) {
      b.rate = 0
      b.sample = now
      b.last = done
    } else if (now - b.sample >= 500) {
      b.rate = Math.max(0, (done - b.last) * 1000 / (now - b.sample))
      b.sample = now
      b.last = done
    }
    b.bar.max = b.total || 1
    b.bar.value = done || (!b.total && count('Verified') === b.rows.length ? 1 : 0)
    const pct = Math.floor(b.bar.value / b.bar.max * 100)
    const eta = b.rate > 0 && done < b.total ? Math.ceil((b.total - done) / b.rate) : 0
    const active = b.started && !b.ended && !suspended && !b.local && !b.remote
    b.view.classList.toggle('transferring', active)
    b.stats.textContent = pct + '% · ' + bytes(done) + ' / ' + bytes(b.total) +
      (active && b.rate > 0 ? ' · ' + bytes(b.rate) + '/s' + (eta ? ' · ~' + eta + ' s left' : '') : '')
    const elapsedBytes = Math.max(0, done - (b.resumedFrom || 0))
    const avg = Math.round(elapsedBytes * 1000 / Math.max(1, now - b.start))
    b.details.textContent = 'Now ' + bytes(b.rate) + '/s · Average ' + bytes(avg) + '/s · ' +
      count('Verified') + ' verified · ' + count('Queued') + ' queued · ' +
      count('Failed') + ' failed · ' + count('Cancelled') + ' cancelled'
    if (b.current) drawRow(b.current)
    emitSnapshot(b)
  }

  function drawRow(r) {
    r.label.textContent = r.state + ' · ' + bytes(r.offset) + ' / ' + bytes(r.meta.size)
    r.bar.value = r.state === 'Verified' ? r.bar.max : r.offset
  }

  function finishRow(b, r, state) {
    if (r.finished) return
    r.finished = true
    r.state = state
    r.skip?.remove()
    r.writer?.abort().catch(() => {})
    r.writer = null
    r.parts = null
    r.stage = null
    r.block = null
    r.hash = null
    drawRow(r)
    refresh(b, true)
    try { onHistory({ name: r.meta.name, size: r.meta.size, direction: b.sending ? 'Sent' : 'Received', status: state }) } catch {}
  }

  function end(b, msg, notify = true) {
    if (b.ended) return
    b.ended = true
    b.view.setAttribute('data-ended', '')
    b.view.classList.remove('transferring')
    if (notify) emit(b, 'cancel')
    if (b.sending) outgoing = null
    else incoming = null
    reserved -= b.quota
    b.quota = 0
    clearInterval(b.interval)
    for (const r of b.rows) if (!r.finished) finishRow(b, r, msg === 'Cancelled' ? 'Cancelled' : 'Failed')
    b.controls.replaceChildren()
    b.status.textContent = msg
    b.rate = 0
    clearCheckpoint(b)
    cleanupOpfs(b).catch(() => {})
    refresh(b, true)
    if (b.sending) {
      const failed = b.rows.filter(r => r.state === 'Failed')
      if (failed.length && !closed && failed.every(r => r.file)) {
        makeButton(b.controls, 'Retry failed files', () => {
          if (outgoing) return b.status.textContent = 'Finish the current queue before retrying.'
          send(failed.map(r => r.file))
        })
      }
    }
    makeButton(b.controls, 'Dismiss', () => {
      b.dismissed = true
      cleanupOpfs(b).catch(() => {})
      if (!headless) b.view.remove()
      emitSnapshot(null)
    })
    const stateKind = msg === 'Cancelled' ? 'cancelled' :
      msg.startsWith('Transfer completed') ? 'completed' : 'failed'
    notifyState(b, stateKind)
  }

  function close() {
    if (closed) return
    closed = true
    suspended = false
    ac?.abort()
    ac = null
    for (const b of [outgoing, incoming]) if (b) end(b, 'Transfer failed', false)
    try { channel?.close() } catch {}
    channel = null
    pc = null
  }

  function suspend(reason) {
    if (closed) return
    ac?.abort()
    ac = null
    channel = null
    pc = null
    suspended = true
    const label = reason || 'Connection interrupted. Reconnecting…'
    for (const b of [outgoing, incoming]) {
      if (!b || b.ended) continue
      b.rate = 0
      b.status.textContent = label
      refresh(b, true)
      notifyState(b, 'suspended')
    }
  }

  function make(id, sending) {
    const now = performance.now()
    const b = {
      id, sending, rows: [], total: 0, quota: 0, index: 0,
      start: now, sample: now, last: 0, rate: 0, resumedFrom: 0,
      opfsKeys: new Set(), opfsDir: null
    }
    b.view = makeNode(root, 'section')
    const old = headless ? null : root?.querySelectorAll?.('.transfer[data-ended]')
    if (old?.length >= 6) old[0].remove()
    b.view.className = 'transfer'
    makeNode(b.view, 'h2', sending ? 'Sending' : 'Incoming files')
    b.status = makeNode(b.view, 'p', sending ? 'Waiting for receiver' : 'Ready to download')
    b.status.role = 'status'
    b.bar = makeNode(b.view, 'progress')
    b.bar.className = 'beam'
    b.bar.setAttribute('aria-label', sending ? 'Sent' : 'Received')
    b.stats = makeNode(b.view, 'p')
    const details = makeNode(b.view, 'details')
    makeNode(details, 'summary', 'Transfer details')
    b.details = makeNode(details, 'p')
    b.list = makeNode(b.view, 'ol')
    b.controls = makeNode(b.view, 'div')
    b.interval = setInterval(() => refresh(b), 1000)
    return b
  }

  function add(b, meta, file) {
    validate(meta)
    check(b.rows.length < 100)
    const item = makeNode(b.list, 'li')
    const kindLabel = meta.kind && meta.kind !== 'file' ? meta.kind : (meta.type || 'File')
    makeNode(item, 'div', meta.path + ' · ' + kindLabel + ' · ' + bytes(meta.size))
    const r = { meta, file, state: 'Queued', offset: 0, flushed: 0, stageLen: 0, label: makeNode(item, 'small'), bar: makeNode(item, 'progress') }
    r.bar.max = meta.size || 1
    r.bar.setAttribute('aria-label', meta.path)
    const i = b.rows.push(r) - 1
    if (file) r.skip = makeButton(item, 'Skip', () => {
      if (r.state !== 'Queued' || !alive(b)) return
      finishRow(b, r, 'Cancelled')
      emit(b, 'skip', i)
    })
    b.total += meta.size
    for (const row of b.rows) row.bar.hidden = b.rows.length === 1
    drawRow(r)
    emitSnapshot(b)
  }

  function status(b) {
    if (suspended) {
      b.status.textContent = 'Connection interrupted. Reconnecting…'
      notifyState(b, 'suspended')
      return
    }
    if (b.waitingReselect) {
      b.status.textContent = 'Select original files to resume'
      notifyState(b, 'need-reselect', { metas: b.rows.map(r => r.meta) })
      return
    }
    if (b.local) {
      b.status.textContent = 'Paused'
      notifyState(b, 'paused')
      return
    }
    if (b.remote) {
      b.status.textContent = 'Paused by other device'
      notifyState(b, 'paused')
      return
    }
    if (b.started) {
      b.status.textContent = b.sending ? 'Sending files' : 'Receiving files'
      notifyState(b, 'transferring')
      return
    }
    b.status.textContent = b.sending ? 'Waiting for receiver' : 'Ready to download'
    notifyState(b, b.sending ? 'waiting' : 'ready')
  }

  function controls(b) {
    b.controls.replaceChildren()
    if (b.waitingReselect) {
      makeButton(b.controls, 'Select files to resume', () => {
        const input = document.createElement('input')
        input.type = 'file'
        input.multiple = true
        input.onchange = () => {
          if (!input.files?.length) return
          try { provideFiles([...input.files]) }
          catch (e) { b.status.textContent = e.message; emitSnapshot(b) }
        }
        input.click()
      }, 'primary')
      makeButton(b.controls, 'Cancel', () => end(b, 'Cancelled'))
      emitSnapshot(b)
      return
    }
    const pause = makeButton(b.controls, b.local ? 'Resume' : 'Pause', () => {
      b.local = !b.local
      pause.textContent = b.local ? 'Resume' : 'Pause'
      status(b)
      emit(b, 'pause', b.local)
      refresh(b, true)
      if (b.sending) pump(b).catch(close)
    })
    makeButton(b.controls, 'Cancel', () => end(b, 'Cancelled'))
    emitSnapshot(b)
  }

  function offer(b) {
    check(b.rows.length && !b.offered)
    b.offered = true
    refresh(b, true)
    status(b)

    async function accept(method) {
      if (b.picking || b.started || !alive(b)) return
      b.picking = true
      try {
        if (method === 'file') b.handle = await window.showSaveFilePicker({ suggestedName: b.rows[0].meta.name })
        else if (method === 'dir') b.dir = await window.showDirectoryPicker({ mode: 'readwrite' })
        else {
          if (reserved + b.total > cap) throw Error('Discard previous previews first.')
          reserved += b.total
          b.quota = b.total
        }
      } catch (e) {
        b.picking = false
        if (e?.name !== 'AbortError') { b.status.textContent = e.message; emitSnapshot(b) }
        return
      }
      if (!alive(b)) return
      b.started = true
      b.start = performance.now()
      b.sample = b.start
      b.last = 0
      saveCheckpoint(b, 0, 0)
      controls(b)
      next(b)
    }
    b.acceptMethod = accept

    const single = b.rows.length === 1
    const simpleSingle = single && !b.rows[0].meta.path.includes('/')
    const primaryLabel = single ? 'Download' : 'Download All'

    if (b.total <= cap) {
      makeButton(b.controls, primaryLabel, () => accept('auto'), 'primary')
      if (simpleSingle && window.showSaveFilePicker) {
        makeButton(b.controls, 'Save to disk…', () => accept('file'), 'secondary')
      } else if (window.showDirectoryPicker) {
        makeButton(b.controls, 'Save to folder…', () => accept('dir'), 'secondary')
      }
    } else {
      if (single && window.showSaveFilePicker && (simpleSingle || !window.showDirectoryPicker)) {
        makeButton(b.controls, 'Download', () => accept('file'), 'primary')
      } else if (window.showDirectoryPicker) {
        makeButton(b.controls, primaryLabel, () => accept('dir'), 'primary')
      } else {
        const disabledBtn = makeButton(b.controls, primaryLabel, () => {}, 'primary')
        disabledBtn.disabled = true
        const msg = 'This file is larger than 64 MiB. Open this link in Chrome or Edge on desktop to save large files directly to disk.'
        makeNode(b.controls, 'p', msg)
        b.status.textContent = msg
      }
    }
    makeButton(b.controls, 'Decline', () => end(b, 'Cancelled'))
    emitSnapshot(b)
  }

  async function next(b) {
    if (!alive(b)) return
    while (b.rows[b.index]?.finished) b.index++
    const r = b.rows[b.index]
    if (!r) {
      emit(b, 'complete')
      end(b, b.rows.every(x => x.state === 'Verified') ? 'Transfer completed' : 'Transfer completed with skipped files', false)
      return
    }
    b.current = r
    r.state = 'Preparing'
    drawRow(r)
    status(b)
    try {
      r.writer = await destination(b, r.meta)
      if (!r.writer) {
        r.opfsHandle = await openOpfsFile(b, b.index)
        if (r.opfsHandle) r.stage = new Uint8Array(CHECKPOINT)
      }
    } catch {
      return result(b, r, false)
    }
    if (!alive(b) || r.finished) {
      r.writer?.abort().catch(() => {})
      r.writer = null
      return
    }
    r.hash = digest(r.meta)
    r.parts = []
    r.offset = 0
    r.flushed = 0
    r.stageLen = 0
    r.ack = 0
    r.state = 'Receiving files'
    drawRow(r)
    status(b)
    saveCheckpoint(b, b.index, 0)
    emit(b, 'start', b.index)
  }

  function result(b, r, success) {
    if (!alive(b) || r.finished) return
    finishRow(b, r, success ? 'Verified' : 'Failed')
    saveCheckpoint(b, b.index + 1, 0)
    emit(b, 'result', [b.index, success])
    next(b)
  }

  async function pump(b) {
    const r = b.current
    if (!r || r.busy || r.finished || r.sent || r.syncing || !r.file) return
    r.busy = true
    try {
      while (canSend(b) && !r.finished && !b.local && !b.remote &&
        r.pos - r.offset < windowBytes && channel.bufferedAmount < MiB) {
        if (r.pos === r.meta.size) {
          r.sent = true
          r.state = 'Verifying'
          drawRow(r)
          status(b)
          emit(b, 'hash', [b.index, hex(r.hash.digest())])
          break
        }
        if (!r.block || r.pos >= r.blockEnd || r.pos < r.blockEnd - r.block.length) {
          const buf = new Uint8Array(await r.file.slice(r.pos, r.pos + CHECKPOINT).arrayBuffer())
          r.block = buf
          r.blockEnd = r.pos + buf.length
        }
        if (!canSend(b) || r.finished || b.local || b.remote) break
        const start = r.block.length - (r.blockEnd - r.pos)
        const data = r.block.subarray(start, start + chunk)
        check(data.byteLength)
        const packet = new Uint8Array(16 + data.byteLength)
        const header = new DataView(packet.buffer)
        header.setUint32(0, b.id)
        header.setUint32(4, b.index)
        header.setFloat64(8, r.pos)
        packet.set(data, 16)
        r.hash.update(packet.subarray(16))
        channel.send(packet)
        r.pos += data.byteLength
      }
    } catch {
      r.sent = true
      emit(b, 'readError', b.index)
    } finally {
      r.busy = false
    }
  }

  async function receivePacket(data) {
    const header = new DataView(data), b = incoming
    if (!b || header.getUint32(0) !== b.id || header.getUint32(4) < b.index) return
    const r = b.current, piece = new Uint8Array(data, 16)
    check(header.getUint32(4) === b.index && r?.hash && header.getFloat64(8) === r.offset &&
      piece.length > 0 && piece.length <= 16384 && piece.length + r.offset <= r.meta.size)
    if (r.writer) {
      try { await r.writer.write(piece) } catch { return result(b, r, false) }
    } else if (r.opfsHandle) {
      try {
        let i = 0
        while (i < piece.length) {
          const take = Math.min(piece.length - i, CHECKPOINT - r.stageLen)
          r.stage.set(piece.subarray(i, i + take), r.stageLen)
          r.stageLen += take
          i += take
          if (r.stageLen === CHECKPOINT || r.flushed + r.stageLen === r.meta.size) {
            const w = await r.opfsHandle.createWritable({ keepExistingData: true })
            await w.write({ type: 'write', position: r.flushed, data: r.stage.subarray(0, r.stageLen) })
            await w.close()
            r.flushed += r.stageLen
            r.stageLen = 0
            saveCheckpoint(b, b.index, r.flushed)
          }
        }
      } catch {
        return result(b, r, false)
      }
    } else {
      // A hostile peer can send one-byte messages. Bound object overhead too.
      for (let i = 0; i < piece.length;) {
        const pos = r.offset + i, index = Math.floor(pos / CHECKPOINT)
        const block = r.parts[index] ??= new Uint8Array(Math.min(CHECKPOINT, r.meta.size - index * CHECKPOINT))
        const n = Math.min(piece.length - i, block.length - pos % CHECKPOINT)
        block.set(piece.subarray(i, i + n), pos % CHECKPOINT)
        i += n
      }
    }
    if (!alive(b)) return
    r.hash.update(piece)
    r.offset += piece.length
    refresh(b)
    if (r.offset - (r.ack || 0) >= CHECKPOINT || r.offset === r.meta.size) {
      r.ack = r.offset
      emit(b, 'ack', [b.index, r.offset])
    }
  }

  async function verify(b, r, expected) {
    r.state = 'Verifying'
    drawRow(r)
    if (r.offset !== r.meta.size || hex(r.hash.digest()) !== expected) return result(b, r, false)
    try {
      if (r.writer) {
        await r.writer.close()
        r.writer = null
      } else if (r.opfsHandle) {
        if (r.stageLen > 0) {
          const w = await r.opfsHandle.createWritable({ keepExistingData: true })
          await w.write({ type: 'write', position: r.flushed, data: r.stage.subarray(0, r.stageLen) })
          await w.close()
          r.flushed += r.stageLen
          r.stageLen = 0
        }
        const opfsFile = await r.opfsHandle.getFile()
        const buf = await opfsFile.arrayBuffer()
        const file = new File([buf], r.meta.name, { type: 'application/octet-stream' })
        file.kind = r.meta.kind
        file.path = r.meta.path
        b.quota -= file.size
        file.release = () => { reserved -= file.size; file.release = () => {} }
        try { onReceived(file) } catch (e) { file.release(); throw e }
      } else {
        const file = new File(r.parts, r.meta.name, { type: 'application/octet-stream' })
        file.kind = r.meta.kind
        file.path = r.meta.path
        b.quota -= file.size
        file.release = () => { reserved -= file.size; file.release = () => {} }
        try { onReceived(file) } catch (e) { file.release(); throw e }
      }
      result(b, r, true)
    } catch {
      result(b, r, false)
    }
  }

  async function sendSync(b) {
    if (!alive(b) || suspended || !b.started || b.ended) return
    while (b.rows[b.index]?.finished) b.index++
    const r = b.rows[b.index]
    if (!r) {
      emit(b, 'complete')
      end(b, b.rows.every(x => x.state === 'Verified') ? 'Transfer completed' : 'Transfer completed with skipped files', false)
      return
    }
    b.current = r
    const completed = [], skipped = []
    for (let i = 0; i < b.rows.length; i++) {
      if (b.rows[i].state === 'Verified') completed.push(i)
      else if (b.rows[i].state === 'Cancelled') skipped.push(i)
    }
    const offset = r.offset || 0
    if (offset > 0 && !r.hash) r.hash = digest(r.meta)
    const partialHash = offset > 0 ? hex(r.hash.clone().digest()) : null
    r.ack = offset
    r.state = offset === r.meta.size ? 'Verifying' : 'Receiving files'
    status(b)
    drawRow(r)
    refresh(b, true)
    emit(b, 'sync', { completed, skipped, index: b.index, offset, partialHash })
  }

  async function processSync(b, v) {
    for (const idx of v.completed) {
      if (Number.isInteger(idx) && b.rows[idx] && !b.rows[idx].finished) {
        b.rows[idx].offset = b.rows[idx].meta.size
        finishRow(b, b.rows[idx], 'Verified')
      }
    }
    for (const idx of (v.skipped || [])) {
      if (Number.isInteger(idx) && b.rows[idx] && !b.rows[idx].finished) {
        finishRow(b, b.rows[idx], 'Cancelled')
      }
    }
    const row = b.rows[v.index]
    if (!row || row.finished) return
    b.started = true
    b.index = v.index
    b.current = row
    row.skip?.remove()
    row.sent = false
    row.busy = false
    row.block = null
    row.blockEnd = 0
    const doneNow = b.rows.reduce((n, r) => n + r.offset, 0)
    b.start = performance.now()
    b.sample = b.start
    b.last = doneNow
    b.resumedFrom = doneNow

    if (v.offset > 0) {
      row.syncing = true
      let h = digest(row.meta)
      let pos = 0
      let matches = false
      try {
        while (pos < v.offset && alive(b) && !row.finished) {
          const endPos = Math.min(v.offset, pos + CHECKPOINT)
          const buf = new Uint8Array(await row.file.slice(pos, endPos).arrayBuffer())
          h.update(buf)
          pos = endPos
        }
        if (alive(b) && !row.finished) {
          matches = hex(h.clone().digest()) === v.partialHash
        }
      } catch {
        matches = false
      } finally {
        row.syncing = false
      }
      if (!alive(b) || row.finished) return
      if (matches) {
        row.hash = h
        row.pos = v.offset
        row.offset = v.offset
        row.state = v.offset === row.meta.size ? 'Verifying' : 'Sending files'
        const totalDone = b.rows.reduce((n, r) => n + r.offset, 0)
        b.last = totalDone
        b.resumedFrom = totalDone
        status(b)
        drawRow(row)
        refresh(b, true)
        pump(b).catch(close)
        return
      }
      // Partial hash mismatch: restart safely from 0.
      row.hash = digest(row.meta)
      row.pos = 0
      row.offset = 0
      row.state = 'Sending files'
      status(b)
      drawRow(row)
      refresh(b, true)
      emit(b, 'restart-file', b.index)
      pump(b).catch(close)
      return
    }

    row.hash = digest(row.meta)
    row.pos = 0
    row.offset = 0
    row.state = 'Sending files'
    status(b)
    drawRow(row)
    refresh(b, true)
    pump(b).catch(close)
  }

  async function restartReceiverFile(b, r) {
    r.offset = 0
    r.ack = 0
    r.flushed = 0
    r.stageLen = 0
    r.parts = []
    r.hash = digest(r.meta)
    try {
      if (r.writer) {
        await r.writer.seek(0)
        await r.writer.truncate(0)
      } else if (r.opfsHandle) {
        const w = await r.opfsHandle.createWritable({ keepExistingData: false })
        await w.close()
      }
    } catch {
      return result(b, r, false)
    }
    saveCheckpoint(b, b.index, 0)
    r.state = 'Receiving files'
    status(b)
    drawRow(r)
    refresh(b, true)
  }

  async function handle(data) {
    if (closed) return
    if (typeof data !== 'string') return receivePacket(data)
    if (performance.now() - period > 10000) { period = performance.now(); messages = offers = 0 }
    check(++messages < 20000)
    check(data.length <= 8192)
    const { id, to, op, value: v } = JSON.parse(data)
    let b = to === 'out' ? outgoing : incoming
    if (op === 'batch') {
      if (incoming && !incoming.ended) {
        if (incoming.started) return
        incoming.id = id
        incoming.rows = []
        incoming.total = 0
        incoming.offered = false
        incoming.list.replaceChildren()
        incoming.controls.replaceChildren()
        return
      }
      check(++offers <= 12 && !incoming && Number.isInteger(id) && id >= 0 && id < 2 ** 32)
      incoming = make(id, false)
      notifyState(incoming, 'waiting')
      return
    }
    if (to === 'out' && op === 'sync' && outgoing && outgoing.restored && outgoing.id === null && Number.isInteger(id) && id >= 0 && id < 2 ** 32) {
      outgoing.id = id
      saveCheckpoint(outgoing, 0, 0)
    }
    if (!b || b.id !== id) {
      if (!b && incoming && incoming.started && !incoming.ended && ['file', 'offer', 'reset-offer'].includes(op)) return
      return
    }
    const r = b.current
    if (op === 'cancel') return end(b, 'Cancelled', false)
    if (op === 'pause') {
      b.remote = !!v
      status(b)
      refresh(b, true)
      if (b.sending) pump(b).catch(close)
      return
    }
    if (!b.sending) {
      if (op === 'reset-offer') {
        if (b.started || b.ended) return
        b.rows = []
        b.total = 0
        b.offered = false
        b.list.replaceChildren()
        b.controls.replaceChildren()
        b.status.textContent = 'Ready to download'
        refresh(b, true)
        return
      }
      if (op === 'file') {
        if (!b.offered && !b.started) add(b, v)
        return
      }
      if (op === 'offer') {
        if (!b.offered && !b.started) offer(b)
        return
      }
      if (op === 'skip') {
        check(Number.isInteger(v))
        const row = b.rows[v]
        check(row && !row.offset)
        finishRow(b, row, 'Cancelled')
        if (row === r) next(b)
        return
      }
      if (op === 'restart-file') {
        check(Number.isInteger(v))
        if (v !== b.index || !r || r.finished) return
        return restartReceiverFile(b, r)
      }
      if (op === 'readError' && v === b.index) return result(b, r, false)
      if (op === 'hash' && v[0] === b.index) return verify(b, r, v[1])
      if ((op === 'readError' && v < b.index) || (op === 'hash' && v[0] < b.index)) return
    } else {
      if (op === 'complete') {
        check(b.rows.every(row => row.finished))
        return end(b, b.rows.every(row => row.state === 'Verified') ? 'Transfer completed' : 'Transfer completed with skipped files', false)
      }
      if (op === 'sync') {
        check(v && typeof v === 'object')
        check(Array.isArray(v.completed) && v.completed.length <= b.rows.length)
        check(v.skipped === undefined || (Array.isArray(v.skipped) && v.skipped.length <= b.rows.length))
        check(Number.isInteger(v.index) && v.index >= 0 && v.index < b.rows.length)
        check(Number.isSafeInteger(v.offset) && v.offset >= 0 && v.offset <= b.rows[v.index].meta.size)
        check(v.partialHash === null || v.partialHash === undefined ||
          (typeof v.partialHash === 'string' && /^[0-9a-f]{64}$/.test(v.partialHash)))
        if (!b.rows[v.index].file) {
          b.pendingSync = v
          b.waitingReselect = true
          controls(b)
          status(b)
          try { options?.onNeedReselect?.(b.rows.map(row => row.meta)) } catch {}
          return
        }
        return processSync(b, v)
      }
      if (op === 'start') {
        const row = b.rows[v]
        check(Number.isInteger(v) && row && (!r || r.finished))
        if (row.finished) return
        if (!row.file) {
          b.pendingSync = { completed: [], skipped: [], index: v, offset: 0, partialHash: null }
          b.waitingReselect = true
          controls(b)
          status(b)
          try { options?.onNeedReselect?.(b.rows.map(x => x.meta)) } catch {}
          return
        }
        if (!b.started) {
          b.start = performance.now()
          b.sample = b.start
          b.last = 0
        }
        b.started = true
        b.index = v
        b.current = row
        row.skip?.remove()
        row.hash = digest(row.meta)
        row.pos = 0
        row.state = 'Sending files'
        status(b)
        drawRow(row)
        pump(b).catch(close)
        return
      }
      if (op === 'ack') {
        if (v[0] !== b.index || r?.finished) return
        check(Number.isInteger(v[1]) && v[1] >= r.offset && v[1] <= r.pos)
        r.offset = v[1]
        drawRow(r)
        refresh(b)
        pump(b).catch(close)
        return
      }
      if (op === 'result') {
        check(Number.isInteger(v[0]))
        const row = b.rows[v[0]]
        check(row && (!v[1] || (row.sent && row.offset === row.meta.size)))
        finishRow(b, row, v[1] ? 'Verified' : 'Failed')
        return
      }
    }
    close()
  }

  function attach(newChannel, newPc) {
    if (closed) return
    ac?.abort()
    ac = null
    channel = newChannel || null
    pc = newPc || null
    queued = 0
    if (!channel) {
      suspended = true
      return
    }
    suspended = false
    chunk = Math.min(16384, pc?.sctp?.maxMessageSize || 16384) - 16
    check(chunk > 0)
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = CHECKPOINT
    ac = new AbortController()
    const { signal } = ac
    const ch = channel

    ch.addEventListener('bufferedamountlow', () => {
      if (outgoing && !suspended && channel === ch) pump(outgoing).catch(close)
    }, { signal })

    ch.addEventListener('message', e => {
      if (closed || channel !== ch) return
      const cost = typeof e.data === 'string' ? e.data.length * 2 + 256 : e.data.byteLength + 256
      queued += cost
      if (queued > 8 * MiB) return close()
      pending = pending.then(() => {
        if (!closed && channel === ch) return handle(e.data)
      }).catch(close).finally(() => { queued -= cost })
    }, { signal })

    ch.addEventListener('close', () => {
      if (!closed && channel === ch) suspend('Connection interrupted. Reconnecting…')
    }, { signal })

    if (incoming && !incoming.ended) {
      if (incoming.restoring) {
        status(incoming)
        refresh(incoming, true)
      } else if (incoming.started) {
        if (incoming.local) emit(incoming, 'pause', true)
        pending = pending.then(() => sendSync(incoming)).catch(close)
      } else {
        status(incoming)
        refresh(incoming, true)
      }
    }

    if (outgoing && !outgoing.ended) {
      if (outgoing.local) emit(outgoing, 'pause', true)
      if (outgoing.waitingReselect) {
        status(outgoing)
        refresh(outgoing, true)
      } else if (!outgoing.started) {
        if (outgoing.id !== null) {
          emit(outgoing, 'batch')
          outgoing.rows.forEach(r => emit(outgoing, 'file', r.meta))
          emit(outgoing, 'offer')
        }
        status(outgoing)
        refresh(outgoing, true)
      } else {
        status(outgoing)
        refresh(outgoing, true)
        if (outgoing.pendingSync) {
          const sync = outgoing.pendingSync
          outgoing.pendingSync = null
          pending = pending.then(() => processSync(outgoing, sync)).catch(close)
        }
      }
    }
  }

  function buildMetas(files) {
    if (!files.length || files.length > 100) throw Error('Choose 1–100 files per queue.')
    return Array.from(files, file => {
      const meta = {
        name: file.name,
        path: file.path || file.webkitRelativePath || file.name,
        size: file.size,
        type: file.type || '',
        kind: file.kind || 'file'
      }
      validate(meta)
      return meta
    })
  }

  function send(files) {
    if (closed || outgoing) throw Error('Wait for the current queue or reconnect.')
    const metas = buildMetas(files)
    const b = outgoing = make(crypto.getRandomValues(new Uint32Array(1))[0], true)
    emit(b, 'batch')
    metas.forEach((meta, i) => {
      add(b, meta, files[i])
      emit(b, 'file', meta)
    })
    emit(b, 'offer')
    saveCheckpoint(b, 0, 0)
    b.restoring = false
    controls(b)
    status(b)
    refresh(b, true)
  }

  function updateFiles(files) {
    if (closed) throw Error('Transfer connection closed.')
    if (!outgoing) return send(files)
    if (outgoing.started || outgoing.ended) throw Error('Transfer already started.')
    const metas = buildMetas(files)
    const b = outgoing
    b.rows = []
    b.total = 0
    b.index = 0
    b.current = null
    b.waitingReselect = false
    b.list.replaceChildren()
    emit(b, 'reset-offer')
    metas.forEach((meta, i) => {
      add(b, meta, files[i])
      emit(b, 'file', meta)
    })
    emit(b, 'offer')
    saveCheckpoint(b, 0, 0)
    b.restoring = false
    controls(b)
    status(b)
    refresh(b, true)
  }

  function restoreOffer(metasOrState, explicitBatchId) {
    if (closed || outgoing) throw Error('Wait for the current queue or reconnect.')
    let metas = metasOrState, batchId = explicitBatchId
    if (metasOrState && !Array.isArray(metasOrState) && Array.isArray(metasOrState.files)) {
      metas = metasOrState.files
      batchId ??= metasOrState.batchId
    }
    if ((!metas || batchId == null) && sessionKey) {
      try {
        const saved = JSON.parse(sessionStorage.getItem('beam:tx-out:' + sessionKey))
        if (saved) {
          metas ||= saved.files
          batchId ??= saved.batchId
        }
      } catch {}
    }
    if (!Array.isArray(metas) || !metas.length || metas.length > 100) throw Error('No valid files to restore.')
    for (const meta of metas) validate(meta)
    const validId = Number.isInteger(batchId) && batchId >= 0 && batchId < 2 ** 32 ? batchId : null
    const b = outgoing = make(validId, true)
    b.restored = true
    b.waitingReselect = true
    metas.forEach(meta => add(b, meta, null))
    b.restoring = false
    controls(b)
    status(b)
    refresh(b, true)
  }

  function provideFiles(files) {
    if (closed || !outgoing || outgoing.ended) throw Error('No pending transfer to resume.')
    const b = outgoing
    const pool = Array.from(files || [])
    const matched = new Map()
    const used = new Set()

    for (let i = 0; i < b.rows.length; i++) {
      const r = b.rows[i]
      if (r.finished || r.file) continue
      const idx = pool.findIndex((f, j) => !used.has(j) &&
        (f.path || f.webkitRelativePath || f.name) === r.meta.path &&
        f.name === r.meta.name && f.size === r.meta.size)
      if (idx >= 0) { matched.set(i, pool[idx]); used.add(idx) }
    }
    for (let i = 0; i < b.rows.length; i++) {
      const r = b.rows[i]
      if (r.finished || r.file || matched.has(i)) continue
      const idx = pool.findIndex((f, j) => !used.has(j) && f.name === r.meta.name && f.size === r.meta.size)
      if (idx >= 0) { matched.set(i, pool[idx]); used.add(idx) }
    }

    const sync = b.pendingSync
    const missing = []
    for (let i = 0; i < b.rows.length; i++) {
      const r = b.rows[i]
      if (r.finished || r.file) continue
      if (sync && (i < sync.index || sync.completed.includes(i) || (sync.skipped || []).includes(i))) continue
      if (!matched.has(i)) missing.push(r.meta.name)
    }
    if (missing.length) {
      const err = Error('Select the original files to resume (' + missing.slice(0, 3).join(', ') + (missing.length > 3 ? '…' : '') + ').')
      b.status.textContent = err.message
      throw err
    }

    for (const [i, file] of matched) b.rows[i].file = file
    b.waitingReselect = false
    controls(b)
    if (sync) {
      b.pendingSync = null
      pending = pending.then(() => processSync(b, sync)).catch(close)
    } else {
      if (!b.started && b.id === null) b.id = crypto.getRandomValues(new Uint32Array(1))[0]
      if (!b.started && canSend(b)) {
        emit(b, 'batch')
        b.rows.forEach(r => emit(b, 'file', r.meta))
        emit(b, 'offer')
      }
      saveCheckpoint(b, b.index, 0)
      status(b)
      refresh(b, true)
    }
  }

  async function restoreIncoming(metasArg, stateArg) {
    if (closed || incoming) return
    let state = stateArg
    if (!state && sessionKey) {
      try { state = JSON.parse(sessionStorage.getItem('beam:tx:' + sessionKey)) } catch {}
    }
    const metas = Array.isArray(metasArg) && metasArg.length ? metasArg : state?.files
    if (!state || !Number.isInteger(state.batchId) || state.batchId < 0 || state.batchId >= 2 ** 32) return
    if (!Array.isArray(metas) || !metas.length || metas.length > 100) return
    for (const meta of metas) validate(meta)

    const b = incoming = make(state.batchId, false)
    b.restored = true
    b.restoring = true
    b.started = true
    metas.forEach(meta => add(b, meta, null))
    if (b.total > cap) {
      incoming = null
      b.view.remove()
      throw Error('Cannot restore transfers larger than 64 MiB.')
    }
    if (reserved + b.total > cap) {
      incoming = null
      b.view.remove()
      throw Error('Discard previous previews first.')
    }
    reserved += b.total
    b.quota = b.total

    const completedSet = new Set(Array.isArray(state.completedIndices) ? state.completedIndices : [])
    for (const idx of completedSet) {
      const r = b.rows[idx]
      if (!r) continue
      try {
        const handle = await openOpfsFile(b, idx)
        const opfsFile = handle ? await handle.getFile() : null
        if (opfsFile && opfsFile.size === r.meta.size) {
          const buf = await opfsFile.arrayBuffer()
          const file = new File([buf], r.meta.name, { type: 'application/octet-stream' })
          file.kind = r.meta.kind
          file.path = r.meta.path
          b.quota -= file.size
          file.release = () => { reserved -= file.size; file.release = () => {} }
          try { onReceived(file, { restored: true }) } catch (e) { file.release(); throw e }
          r.offset = r.meta.size
          finishRow(b, r, 'Verified')
        }
      } catch {}
    }

    let idx = Number.isInteger(state.currentIndex) && state.currentIndex >= 0 ? state.currentIndex : 0
    while (b.rows[idx]?.finished) idx++
    b.index = idx
    const cur = b.rows[idx]
    if (!cur) {
      controls(b)
      if (canSend(b)) emit(b, 'complete')
      end(b, b.rows.every(x => x.state === 'Verified') ? 'Transfer completed' : 'Transfer completed with skipped files', false)
      return
    }

    b.current = cur
    cur.opfsHandle = await openOpfsFile(b, idx)
    if (cur.opfsHandle) cur.stage = new Uint8Array(CHECKPOINT)
    let aligned = 0
    if (cur.opfsHandle && Number.isSafeInteger(state.offset) && state.offset > 0) {
      try {
        const opfsFile = await cur.opfsHandle.getFile()
        aligned = Math.min(opfsFile.size, Math.floor(state.offset / CHECKPOINT) * CHECKPOINT, cur.meta.size)
        const h = digest(cur.meta)
        let pos = 0
        while (pos < aligned) {
          const endPos = Math.min(aligned, pos + CHECKPOINT)
          const buf = new Uint8Array(await opfsFile.slice(pos, endPos).arrayBuffer())
          h.update(buf)
          pos = endPos
        }
        cur.hash = h
      } catch {
        aligned = 0
        cur.hash = digest(cur.meta)
      }
    } else {
      cur.hash = digest(cur.meta)
    }

    cur.parts = []
    cur.offset = aligned
    cur.flushed = aligned
    cur.stageLen = 0
    cur.ack = aligned
    const doneNow = b.rows.reduce((n, r) => n + r.offset, 0)
    b.start = performance.now()
    b.sample = b.start
    b.last = doneNow
    b.resumedFrom = doneNow

    b.restoring = false
    controls(b)
    status(b)
    drawRow(cur)
    refresh(b, true)
    if (canSend(b)) pending = pending.then(() => sendSync(b)).catch(close)
  }

  if (initialChannel) attach(initialChannel, initialPc)
  else suspended = true

  return { send, close, attach, suspend, updateFiles, restoreOffer, provideFiles, restoreIncoming }
}
