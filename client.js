import { connect } from './network.js'
import { setup } from './transfer.js'
import { authenticate } from './identity.js'

const $ = s => document.querySelector(s)
const home = $('#home'), work = $('#workspace'), modal = $('#modal'), status = $('#status')

const read = (k, f) => { try { return JSON.parse(localStorage.getItem('beam:' + k)) ?? f } catch { return f } }
const save = (k, v) => { try { localStorage.setItem('beam:' + k, JSON.stringify(v)) } catch {} }
const ssRead = (k, f = null) => { try { return JSON.parse(sessionStorage.getItem(k)) ?? f } catch { return f } }
const ssSave = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)) } catch {} }
const ssDel = k => { try { sessionStorage.removeItem(k) } catch {} }

const HOST_SESSION_KEY = 'beam:host-session'
const guestSessionKey = token => 'beam:guest:' + token

const prefs = read('settings', {
  name: 'Device ' + crypto.getRandomValues(new Uint16Array(1))[0],
  theme: 'system',
  history: false,
  identity: false
})

const deviceType = /iPad|Tablet/i.test(navigator.userAgent)
  ? 'Tablet'
  : /Android|iPhone/i.test(navigator.userAgent)
    ? RegExp.lastMatch
    : 'Computer'

status.textContent = 'Ready'

const peers = new Map()
const cards = new Map()
const results = new Map()

let session = null
let activeRole = null // 'host' | 'guest'
let activeMode = 'send' // 'send' | 'drop'
let selected = [] // File[] currently selected by sender (in memory)
let restoredMetas = [] // metadata restored across refresh while waiting for reselect
let restoredInline = [] // sparse inline File[] restored across refresh
let needsReselect = false
let inlinePayloads = {} // { [idx]: { text, name, kind, type } } for text/link shares
let hostSettings = {
  password: '',
  requireApproval: false,
  oneTime: false,
  minutes: 15,
  max: 8,
  showVerify: false
}
let currentInvite = null // { token, code, hostSecret, expires, hasPassword, requireApproval, oneTime, max }
let lock = null
let receiveToken = null
let hostUI = null // references to workspace DOM elements for sender/receiver
let guestUI = null
let guestEngine = null
let guestHostOnline = true
let autoDownloadQueue = Promise.resolve()

function el(tag, cls = '', ...kids) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.append(...kids)
  return node
}
const row = (...kids) => el('div', 'row', ...kids)
const stack = (...kids) => el('div', 'stack', ...kids)
const title = t => el('h2', '', t)
const note = t => el('p', 'muted', t)
function btn(t, fn, cls = 'secondary') {
  const b = el('button', cls, t)
  b.type = 'button'
  b.onclick = () => Promise.resolve().then(fn).catch(error)
  return b
}
const primary = (t, fn) => btn(t, fn, 'primary')
function field(type, value = '', maxLength = 128) {
  const i = el('input')
  i.type = type
  i.value = value
  i.maxLength = maxLength
  return i
}
function link(t, url, download) {
  const a = el('a', 'secondary', t)
  a.href = url
  if (download) a.download = download
  else { a.target = '_blank'; a.rel = 'noopener noreferrer' }
  return a
}
const label = (text, input) => el('label', 'stack', text, input)

function dialog(t, ...kids) {
  modal.setAttribute('aria-label', t)
  modal.replaceChildren(row(title(t), btn('Close', () => modal.close())), ...kids)
  if (!modal.open) modal.showModal()
}

const notice = el('output', 'toast')
notice.hidden = true
document.body.append(notice)
let fade = null
function inform(s) {
  notice.textContent = s
  notice.hidden = false
  clearTimeout(fade)
  fade = setTimeout(() => { notice.hidden = true }, 5500)
  if (modal.open) modal.append(notice)
  else document.body.append(notice)
}
function error(e) {
  if (e?.name !== 'AbortError') inform(e?.message || 'Action unavailable. Try again.')
}

async function copy(value, labelText = 'Copied') {
  try {
    await navigator.clipboard.writeText(value)
    inform(labelText)
  } catch {
    const t = el('textarea')
    t.value = value
    dialog('Copy link', t)
    t.select()
  }
}

const bytes = n => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1048576).toFixed(2) + ' MiB'

const scheme = matchMedia('(prefers-color-scheme: dark)')
const applyTheme = () => {
  document.documentElement.dataset.theme = prefs.theme === 'system'
    ? (scheme.matches ? 'dark' : 'light')
    : prefs.theme
}
scheme.addEventListener('change', applyTheme)
applyTheme()

function fileMeta(f) {
  return {
    name: f.name,
    path: f.path || f.webkitRelativePath || f.name,
    size: f.size,
    type: f.type || '',
    kind: f.kind || 'file'
  }
}

function buildInlinePayloads(files) {
  const map = {}
  files.forEach((f, idx) => {
    if ((f.kind === 'text' || f.kind === 'link') && f._inlineText !== undefined && f.size <= 65536) {
      map[idx] = { text: f._inlineText, name: f.name, kind: f.kind, type: f.type || 'text/plain' }
    }
  })
  return map
}

function persistHostSession() {
  if (activeRole !== 'host' || !currentInvite?.token || !currentInvite?.hostSecret) return
  const metas = selected.length ? selected.map(fileMeta) : restoredMetas
  ssSave(HOST_SESSION_KEY, {
    token: currentInvite.token,
    code: currentInvite.code,
    hostSecret: currentInvite.hostSecret,
    expires: currentInvite.expires,
    mode: activeMode,
    hasPassword: !!currentInvite.hasPassword,
    requireApproval: !!hostSettings.requireApproval,
    oneTime: !!hostSettings.oneTime,
    minutes: hostSettings.minutes,
    max: hostSettings.max,
    showVerify: !!hostSettings.showVerify,
    files: metas,
    inlinePayloads: selected.length ? buildInlinePayloads(selected) : inlinePayloads
  })
}

function clearHostSession() {
  ssDel(HOST_SESSION_KEY)
}

function persistGuestSession(patch = {}) {
  if (activeRole !== 'guest' || !receiveToken) return
  const existing = ssRead(guestSessionKey(receiveToken), {})
  ssSave(guestSessionKey(receiveToken), {
    ...existing,
    token: receiveToken,
    ...patch
  })
}

function clearGuestSession(token = receiveToken) {
  if (!token) return
  ssDel(guestSessionKey(token))
  ssDel('beam:tx:' + token)
}

function setStatus(text, pillEl, pillState = '') {
  status.textContent = text
  if (pillEl) {
    pillEl.textContent = text
    if (pillState) pillEl.dataset.state = pillState
    else delete pillEl.dataset.state
  }
}

// Secondary features & settings dialogs
function settings() {
  const name = field('text', prefs.name, 64)
  const history = field('checkbox')
  const remember = field('checkbox')
  history.checked = !!prefs.history
  remember.checked = !!prefs.identity

  const trusted = stack()
  for (const [id, v] of Object.entries(read('trusted', {}))) {
    const item = row(
      note(v.name + ' · ' + new Date(v.time).toLocaleString()),
      btn('Forget', () => {
        const list = read('trusted', {})
        delete list[id]
        save('trusted', list)
        item.remove()
      })
    )
    trusted.append(item)
  }

  dialog(
    'Settings',
    label('Device name', name),
    el('label', 'row', history, 'Keep local transfer history'),
    el('label', 'row', remember, 'Remember verified devices'),
    note('Optional: remembers verified device keys across transfers.'),
    trusted,
    row(
      primary('Save settings', () => {
        if (!name.value.trim()) return inform('Enter a device name')
        Object.assign(prefs, { name: name.value.trim(), history: history.checked, identity: remember.checked })
        save('settings', prefs)
        modal.close()
        inform('Settings saved')
      }),
      btn('Troubleshooting', diagnostics)
    )
  )
}

function historyView() {
  const items = read('history', [])
  dialog(
    'Transfer history',
    note('Local metadata only. File contents are never stored here.'),
    ...items.map(h => row(
      note([h.name, bytes(h.size), h.direction, h.device, h.status, new Date(h.at).toLocaleString()].filter(Boolean).join(' · ')),
      btn('Remove', () => {
        save('history', items.filter(i => i !== h))
        historyView()
      })
    )),
    items.length
      ? btn('Clear history', () => { save('history', []); historyView() })
      : note('No records yet. Enable history in Settings.')
  )
}

function diagnostics() {
  const data = {
    secure: isSecureContext,
    rtc: !!window.RTCPeerConnection,
    disk: !!window.showSaveFilePicker,
    folderWrite: !!window.showDirectoryPicker,
    folderRead: 'webkitdirectory' in picker,
    opfs: !!navigator.storage?.getDirectory,
    clipboard: !!navigator.clipboard,
    camera: !!navigator.mediaDevices,
    nativeShare: !!navigator.share,
    wakeLock: !!navigator.wakeLock,
    serviceWorker: 'serviceWorker' in navigator,
    connections: [...peers.values()].map(p => ({
      state: p.pc?.connectionState,
      ice: p.pc?.iceConnectionState,
      route: p.route,
      restarts: p.restarts
    }))
  }
  const text = JSON.stringify(data, null, 2)
  dialog(
    'Troubleshooting',
    el('pre', '', text),
    row(
      btn('Copy info', () => copy(text)),
      btn('Test server', async () => {
        const t = performance.now()
        const res = await fetch('/?probe=1', { cache: 'no-store' })
        inform(res.ok ? 'Server responded in ' + Math.round(performance.now() - t) + ' ms' : 'Server unavailable')
      })
    ),
    note('Both devices must stay online to transfer files directly. If transfers fail across different networks, a TURN relay may be needed.')
  )
}

async function wake() {
  if (lock) {
    await lock.release()
    lock = null
    return inform('Screen wake lock released')
  }
  lock = await navigator.wakeLock.request('screen')
  lock.onrelease = () => { lock = null }
  inform('Screen will stay awake while visible')
}

function help() {
  dialog(
    'Using Beam',
    note('1. Select or drop files to generate a private sharing link and QR code.'),
    note('2. Send the link to the recipient. Only people with the link can access your files.'),
    note('3. The recipient clicks Download to transfer files directly between devices.'),
    note('Both devices stay connected automatically, and interrupted connections recover in the background.'),
    row(
      link('Privacy', '/privacy.html'),
      btn('Troubleshooting', diagnostics),
      ...(navigator.wakeLock ? [btn(lock ? 'Release wake lock' : 'Keep screen awake', wake)] : [])
    )
  )
}

function moreMenu() {
  dialog(
    'More sharing options',
    note('Choose another way to share or view past activity.'),
    stack(
      row(
        btn('Select Folder', () => { modal.close(); pick('folders') }),
        btn('Photos & Videos', () => { modal.close(); pick('photos') })
      ),
      row(
        btn('Share Text', () => { modal.close(); editor('text') }),
        btn('Share Link', () => { modal.close(); editor('links') }),
        btn('Clipboard', () => { modal.close(); choose('clipboard') })
      ),
      row(
        btn('Request Files', () => { modal.close(); startDropHost() }),
        btn('History', () => { modal.close(); historyView() }),
        btn('Help', () => { modal.close(); help() })
      )
    )
  )
}

// File picking & editors
const picker = el('input')
picker.type = 'file'
picker.multiple = true
let pickerMode = 'add' // 'add' | 'reselect' | 'guest-drop'

picker.onchange = () => {
  const files = [...picker.files]
  if (!files.length) return
  if (pickerMode === 'reselect') {
    pickerMode = 'add'
    handleReselectFiles(files)
    return
  }
  if (pickerMode === 'guest-drop') {
    pickerMode = 'add'
    handleGuestDropFiles(files)
    return
  }
  addSenderFiles(files)
}

function pick(kind, mode = 'add') {
  pickerMode = mode
  picker.value = ''
  picker.accept = kind === 'photos' ? 'image/*,video/*' : ''
  if (kind === 'folders' && !('webkitdirectory' in picker)) return inform('Folder selection unavailable in this browser. Select files instead.')
  picker.toggleAttribute('webkitdirectory', kind === 'folders')
  picker.click()
}

function editor(kind, value = '') {
  const text = el('textarea')
  const desc = field('text', '', 60)
  text.value = value
  text.maxLength = 65536
  text.rows = 6
  const url = kind === 'links'
  dialog(
    url ? 'Share a link' : 'Share text',
    label(url ? 'Website URL' : 'Note, snippet or message', text),
    ...(url ? [label('Optional title', desc)] : []),
    primary('Share now', () => {
      let body = text.value
      if (!body.trim()) return inform('Enter content first')
      if (url) {
        const u = new URL(body.trim())
        if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw Error('Use a public HTTP or HTTPS link')
        body = u.href
      }
      const name = (desc.value.trim().replace(/[\\/:*?"<>|]/g, '_') || (url ? 'Link' : 'Note') + ' ' + (selected.length + 1)) + '.txt'
      const f = new File([body], name, { type: 'text/plain' })
      f.kind = url ? 'link' : 'text'
      f._inlineText = body
      modal.close()
      addSenderFiles([f])
    })
  )
}

async function choose(kind) {
  if (kind === 'clipboard') {
    try { return editor('text', await navigator.clipboard.readText()) } catch { return editor('text') }
  }
  if (kind === 'text' || kind === 'links') return editor(kind)
  if (kind === 'receive') return joinDialog()
  if (kind === 'more') return moreMenu()
  if (kind === 'files' || kind === 'folders' || kind === 'photos') return pick(kind)
}

function hasAnyTransferStarted() {
  for (const p of peers.values()) {
    if (p.transferStarted) return true
  }
  return false
}

function addSenderFiles(files) {
  if (activeRole === 'guest' && activeMode === 'drop') {
    return handleGuestDropFiles(files)
  }
  if (activeRole === 'host' && hasAnyTransferStarted()) {
    return inform('Wait for the active transfer to finish before changing files.')
  }
  for (const f of files) {
    if (selected.length >= 100) { inform('Up to 100 files per share'); break }
    f.path = f.path || f.webkitRelativePath || f.name
    if (selected.some(g => g.path === f.path && g.size === f.size && g.lastModified === f.lastModified)) {
      inform('Duplicate file skipped')
      continue
    }
    selected.push(f)
  }
  if (!selected.length) return

  if (!session || activeRole !== 'host') {
    startAutoHostSession()
  } else {
    needsReselect = false
    inlinePayloads = buildInlinePayloads(selected)
    persistHostSession()
    renderHostFiles()
    for (const p of peers.values()) {
      try { p.engine?.updateFiles(selected) } catch {}
    }
  }
}

function removeSenderFile(index) {
  if (hasAnyTransferStarted()) return inform('Cannot remove files after download has started.')
  selected.splice(index, 1)
  if (!selected.length) {
    cancelSharing(false)
    return
  }
  inlinePayloads = buildInlinePayloads(selected)
  persistHostSession()
  renderHostFiles()
  for (const p of peers.values()) {
    try { p.engine?.updateFiles(selected) } catch {}
  }
}

function handleReselectFiles(files) {
  const pool = [...files]
  const used = new Set()
  const matched = []
  const missing = []

  for (let i = 0; i < restoredMetas.length; i++) {
    const meta = restoredMetas[i]
    if (restoredInline[i]) {
      matched[i] = restoredInline[i]
      continue
    }
    let idx = pool.findIndex((f, j) => !used.has(j) &&
      (f.path || f.webkitRelativePath || f.name) === meta.path &&
      f.name === meta.name && f.size === meta.size)
    if (idx < 0) {
      idx = pool.findIndex((f, j) => !used.has(j) && f.name === meta.name && f.size === meta.size)
    }
    if (idx < 0) {
      missing.push(meta.name)
    } else {
      const f = pool[idx]
      f.path = meta.path
      f.kind = meta.kind
      used.add(idx)
      matched[i] = f
    }
  }

  if (missing.length) {
    return inform('Selected files do not match (' + missing.slice(0, 2).join(', ') + (missing.length > 2 ? '…' : '') + ').')
  }

  selected = matched
  needsReselect = false
  restoredMetas = []
  restoredInline = []
  inlinePayloads = buildInlinePayloads(selected)
  persistHostSession()
  renderHostFiles()
  inform('Files verified and ready')

  for (const p of peers.values()) {
    if (!p.engine) continue
    try {
      if (p.waitingReselect) {
        p.engine.provideFiles(selected)
        p.waitingReselect = false
      } else {
        p.engine.updateFiles(selected)
      }
    } catch (e) {
      error(e)
    }
  }
}

// Host sharing screen
function showWorkspace(headingText, cancelLabel, onCancel) {
  home.hidden = true
  work.hidden = false
  const header = row(el('h1', '', headingText), btn(cancelLabel, onCancel, 'danger'))
  work.replaceChildren(header)
}

function startAutoHostSession() {
  if (!window.RTCPeerConnection || !isSecureContext) {
    throw Error('Open Beam over HTTPS in a supported browser.')
  }
  activeRole = 'host'
  activeMode = 'send'
  needsReselect = false
  restoredMetas = []
  hostSettings = {
    password: '',
    requireApproval: false,
    oneTime: false,
    minutes: 15,
    max: 8,
    showVerify: false
  }
  buildHostWorkspace('Share files')
  session = connect({
    mode: 'send',
    name: prefs.name,
    type: deviceType,
    password: hostSettings.password,
    minutes: hostSettings.minutes,
    max: hostSettings.max,
    requireApproval: hostSettings.requireApproval,
    oneTime: hostSettings.oneTime
  }, onSessionEvent)
}

function startDropHost() {
  if (!window.RTCPeerConnection || !isSecureContext) {
    throw Error('Open Beam over HTTPS in a supported browser.')
  }
  activeRole = 'host'
  activeMode = 'drop'
  selected = []
  restoredMetas = []
  needsReselect = false
  hostSettings = {
    password: '',
    requireApproval: false,
    oneTime: false,
    minutes: 15,
    max: 8,
    showVerify: false
  }
  buildHostWorkspace('Request files')
  session = connect({
    mode: 'drop',
    name: prefs.name,
    type: deviceType,
    password: hostSettings.password,
    minutes: hostSettings.minutes,
    max: hostSettings.max,
    requireApproval: hostSettings.requireApproval,
    oneTime: hostSettings.oneTime
  }, onSessionEvent)
}

function buildHostWorkspace(headingText) {
  showWorkspace(headingText, 'Cancel Sharing', () => cancelSharing(true))

  const statusPill = el('span', 'status-pill', 'Preparing link…')
  const bannerBox = stack()
  const qrCanvas = el('canvas', 'qr')
  qrCanvas.setAttribute('aria-label', 'Sharing link QR code')
  const codeText = note('')
  const qrDownload = link('Download QR', '#', 'Beam-QR.png')
  qrDownload.hidden = true

  const qrWrap = el('div', 'qr-wrap stack', qrCanvas, codeText, qrDownload)
  let qrVisible = true

  const linkText = el('span', '', 'Creating link…')
  const copyBtn = primary('Copy Link', () => {
    if (!currentInvite?.token) return
    copy(location.origin + '/#' + currentInvite.token, 'Link copied')
  })
  copyBtn.disabled = true
  const shareBtn = navigator.share
    ? btn('Share', () => navigator.share({ title: 'Beam files', url: location.origin + '/#' + currentInvite.token }))
    : null
  if (shareBtn) shareBtn.disabled = true
  const qrToggle = btn('Hide QR', () => {
    qrVisible = !qrVisible
    qrWrap.hidden = !qrVisible
    qrToggle.textContent = qrVisible ? 'Hide QR' : 'Show QR'
  })

  const linkBox = el('div', 'link-box', linkText, copyBtn, ...(shareBtn ? [shareBtn] : []))
  const fileSummary = el('strong', '', '')
  const fileList = el('div', 'queue')
  const addMoreRow = row(
    btn('Add files', () => pick('files')),
    btn('Advanced Settings', openAdvancedSettings)
  )

  const requestsBox = stack()
  const verifyBox = stack()
  const transfersBox = stack()

  const rightCol = stack(
    row(statusPill),
    bannerBox,
    linkBox,
    row(qrToggle),
    ...(activeMode === 'send' ? [fileSummary, fileList] : [note('Share this link with someone to receive their files directly on this device.')]),
    addMoreRow,
    requestsBox,
    verifyBox
  )

  const mainPanel = el('section', 'panel share-layout', qrWrap, rightCol)
  work.append(mainPanel, transfersBox)

  hostUI = {
    statusPill,
    bannerBox,
    qrCanvas,
    qrWrap,
    codeText,
    qrDownload,
    linkText,
    copyBtn,
    shareBtn,
    fileSummary,
    fileList,
    addMoreRow,
    requestsBox,
    verifyBox,
    transfersBox
  }
  setStatus('Preparing link…', statusPill)
  renderHostFiles()
}

function renderHostFiles() {
  if (!hostUI || activeMode !== 'send') return
  const list = selected.length ? selected.map(fileMeta) : restoredMetas
  const total = list.reduce((n, f) => n + f.size, 0)
  hostUI.fileSummary.textContent = list.length + (list.length === 1 ? ' file · ' : ' files · ') + bytes(total)

  const locked = hasAnyTransferStarted()
  hostUI.fileList.replaceChildren(...list.map((f, i) => {
    const canRemove = !locked && !needsReselect && selected.length > 0
    return row(
      stack(el('b', '', f.path), note(bytes(f.size))),
      ...(canRemove ? [btn('Remove', () => removeSenderFile(i))] : [])
    )
  }))

  // Reselect banner when files were lost across page refresh
  hostUI.bannerBox.replaceChildren()
  if (needsReselect) {
    const banner = el(
      'div',
      'banner-warn stack',
      el('strong', '', 'Page refreshed — reselect your original file(s) to continue'),
      note('For your privacy, browsers clear local file access when a page reloads. Your sharing link and session remain active.'),
      row(primary('Reselect files', () => pick('files', 'reselect')))
    )
    hostUI.bannerBox.append(banner)
  }

  // Update Add files visibility
  const addFilesBtn = hostUI.addMoreRow.querySelector('button')
  if (addFilesBtn) addFilesBtn.hidden = locked || needsReselect
}

async function renderInviteDetails(invite) {
  if (!hostUI) return
  currentInvite = invite
  const url = location.origin + '/#' + invite.token
  hostUI.linkText.textContent = url
  hostUI.copyBtn.disabled = false
  if (hostUI.shareBtn) hostUI.shareBtn.disabled = false
  hostUI.codeText.textContent = 'Code: ' + invite.code.slice(0, 3) + ' ' + invite.code.slice(3)
  await BeamLib.qr.toCanvas(hostUI.qrCanvas, url, { width: 240, margin: 2 })
  hostUI.qrDownload.href = hostUI.qrCanvas.toDataURL()
  hostUI.qrDownload.hidden = false
  persistHostSession()
}

function openAdvancedSettings() {
  if (!session || activeRole !== 'host') return
  const pw = field('password', hostSettings.password, 128)
  pw.placeholder = currentInvite?.hasPassword ? 'Leave unchanged or enter new' : 'Optional password'
  const clearPw = field('checkbox')
  const approval = field('checkbox')
  approval.checked = !!hostSettings.requireApproval
  const oneTime = field('checkbox')
  oneTime.checked = !!hostSettings.oneTime
  const verifyToggle = field('checkbox')
  verifyToggle.checked = !!hostSettings.showVerify

  const expiry = el('select')
  for (const [mins, labelTxt] of [[5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours']]) {
    const opt = el('option', '', labelTxt)
    opt.value = String(mins)
    if (Number(hostSettings.minutes) === mins) opt.selected = true
    expiry.append(opt)
  }

  dialog(
    'Advanced Settings',
    label('Password protection', pw),
    ...(currentInvite?.hasPassword ? [el('label', 'row', clearPw, 'Remove existing password')] : []),
    el('label', 'row', approval, 'Require sender approval before download'),
    el('label', 'row', oneTime, 'One-time download link'),
    el('label', 'row', verifyToggle, 'Show connection verification code'),
    label('Link expiration', expiry),
    row(
      primary('Apply settings', () => {
        const mins = Number(expiry.value) || 15
        const patch = {
          requireApproval: approval.checked,
          oneTime: oneTime.checked,
          minutes: mins,
          max: oneTime.checked ? 1 : 8
        }
        if (clearPw.checked) patch.password = ''
        else if (pw.value) patch.password = pw.value
        hostSettings = {
          ...hostSettings,
          password: clearPw.checked ? '' : (pw.value || hostSettings.password),
          requireApproval: approval.checked,
          oneTime: oneTime.checked,
          minutes: mins,
          max: patch.max,
          showVerify: verifyToggle.checked
        }
        session.updateSettings(patch)
        persistHostSession()
        renderVerifyCodes()
        modal.close()
        inform('Settings updated')
      }),
      btn('Invalidate link', () => {
        session.revoke()
        modal.close()
        if (hostUI) {
          hostUI.linkText.textContent = 'Sharing link revoked'
          hostUI.copyBtn.disabled = true
          if (hostUI.shareBtn) hostUI.shareBtn.disabled = true
          setStatus('Link invalidated', hostUI.statusPill, 'warn')
        }
        inform('Sharing link invalidated')
      }, 'danger')
    )
  )
}

function renderVerifyCodes() {
  if (!hostUI) return
  hostUI.verifyBox.replaceChildren()
  if (!hostSettings.showVerify) return
  for (const p of peers.values()) {
    if (p.sas) {
      hostUI.verifyBox.append(el('div', 'banner-info', el('span', '', 'Verification code (' + p.name + '): '), el('strong', '', p.sas)))
    }
  }
}

function cancelSharing(ask = true) {
  if (ask && hasAnyTransferStarted() && !confirm('Cancel sharing and stop active transfers?')) return
  const token = currentInvite?.token
  if (token) {
    for (const id of peers.keys()) ssDel('beam:tx-out:' + token + ':' + id)
  }
  clearHostSession()
  for (const p of peers.values()) {
    try { p.engine?.close() } catch {}
  }
  peers.clear()
  cards.clear()
  session?.cancel()
  session = null
  activeRole = null
  currentInvite = null
  selected = []
  restoredMetas = []
  needsReselect = false
  inlinePayloads = {}
  hostUI = null
  work.hidden = true
  work.replaceChildren()
  home.hidden = false
  setStatus('Ready')
}

// Receiver workflow
function joinDialog(value = '') {
  const code = field('text', value, 512)
  code.placeholder = '6-digit code or link'
  code.autocomplete = 'off'
  const pw = field('password')
  pw.placeholder = 'Leave blank unless required'
  const go = primary('Continue', () => {
    const v = code.value.trim()
    const token = v.startsWith(location.origin + '/#') ? v.split('#')[1] : v
    const numeric = /^\d{6}$/.test(v)
    if (!numeric && !/^[a-f0-9]{48}$/.test(token)) {
      return inform('Enter a 6-digit code or valid Beam sharing link')
    }
    modal.close()
    if (!numeric) {
      location.hash = '#' + token
    } else {
      startGuestSession({ code: v, password: pw.value })
    }
  })
  code.onkeydown = pw.onkeydown = e => { if (e.key === 'Enter') go.click() }
  dialog(
    'Receive files',
    label('Sharing link or 6-digit code', code),
    label('Password (if protected)', pw),
    row(go, ...(navigator.mediaDevices?.getUserMedia ? [btn('Scan QR code', scan)] : []))
  )
}

async function scan() {
  const video = el('video'), canvas = el('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true })
  video.playsInline = true
  video.muted = true
  dialog('Scan sharing QR code', video)
  let cancelled = false, timer = null
  function stop() {
    cancelled = true
    clearInterval(timer)
    video.srcObject?.getTracks().forEach(t => t.stop())
  }
  modal.addEventListener('close', stop, { once: true })
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    if (cancelled) return stop()
    await video.play()
    if (cancelled) return stop()
    timer = setInterval(() => {
      if (!video.videoWidth) return
      canvas.width = 640
      canvas.height = Math.min(1200, 640 * video.videoHeight / video.videoWidth)
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const result = BeamLib.scan(data, width, height)
      if (result?.data.startsWith(location.origin + '/#')) {
        stop()
        modal.close()
        location.hash = '#' + result.data.split('#')[1]
      }
    }, 250)
  } catch (e) {
    stop()
    joinDialog()
    error(e)
  }
}

function startGuestSession(opts) {
  if (!window.RTCPeerConnection || !isSecureContext) {
    throw Error('Open Beam over HTTPS in a supported browser.')
  }
  activeRole = 'guest'
  receiveToken = opts.token || null
  guestHostOnline = true
  const saved = receiveToken ? ssRead(guestSessionKey(receiveToken), null) : null

  showWorkspace('Receive files', 'Leave', leaveGuestSession)
  const statusPill = el('span', 'status-pill', 'Connecting…')
  const bannerBox = stack()
  const passwordBox = stack()
  const transferRoot = stack()
  const receivedRoot = stack()
  const dropBox = stack()
  const detailsEl = el('details', '', el('summary', '', 'Connection details'), note('Encrypted direct peer-to-peer transfer.'))

  const mainPanel = el('section', 'panel stack', row(statusPill), bannerBox, passwordBox, dropBox, transferRoot, receivedRoot, detailsEl)
  work.append(mainPanel)

  guestUI = { statusPill, bannerBox, passwordBox, transferRoot, receivedRoot, dropBox, detailsEl }
  setStatus('Connecting…', statusPill)

  // Restore any in-flight transfer checkpoint immediately on reload
  if (receiveToken) {
    const savedTx = ssRead('beam:tx:' + receiveToken, null)
    if (savedTx) {
      guestEngine = setup(
        null,
        transferRoot,
        (f, meta) => handleReceivedFile(f, receivedRoot, meta),
        h => recordHistory(h, 'Sender'),
        null,
        { sessionKey: receiveToken, onStateChange: s => onGuestTransferState(s) }
      )
      guestEngine.restoreIncoming(savedTx.files, savedTx).catch(() => {})
    }
  }

  session = connect({
    token: opts.token,
    code: opts.code,
    guestId: saved?.guestId,
    guestSecret: saved?.guestSecret,
    password: opts.password || '',
    name: prefs.name,
    type: deviceType
  }, onSessionEvent)
}

function leaveGuestSession() {
  const active = guestEngine && !guestUI?.transferRoot?.querySelector('.transfer[data-ended]') && guestUI?.transferRoot?.querySelector('.transfer')
  if (active && !confirm('Leave this session and stop receiving?')) return
  if (receiveToken) clearGuestSession(receiveToken)
  try { guestEngine?.close() } catch {}
  guestEngine = null
  for (const p of peers.values()) { try { p.engine?.close() } catch {} }
  peers.clear()
  session?.close()
  session = null
  activeRole = null
  receiveToken = null
  guestUI = null
  history.replaceState(null, '', '/')
  work.hidden = true
  work.replaceChildren()
  home.hidden = false
  setStatus('Ready')
}

function showGuestPasswordPrompt(errText = '') {
  if (!guestUI) return
  guestUI.passwordBox.replaceChildren()
  const pw = field('password', '', 128)
  pw.placeholder = 'Enter sharing password'
  const errNote = errText ? el('p', 'danger', errText) : null
  const submit = primary('Unlock files', () => {
    if (!pw.value) return inform('Enter the password')
    session?.submitPassword(pw.value)
  })
  pw.onkeydown = e => { if (e.key === 'Enter') submit.click() }
  guestUI.passwordBox.append(
    el('div', 'stack',
      el('h2', '', 'Password required'),
      note('Enter the password provided by the sender to view and download files.'),
      ...(errNote ? [errNote] : []),
      row(pw, submit)
    )
  )
  setStatus('Password required', guestUI.statusPill, 'warn')
}

function showGuestOfflineBanner(show) {
  if (!guestUI) return
  guestUI.bannerBox.replaceChildren()
  if (!show) return
  guestUI.bannerBox.append(
    el('div', 'banner-warn stack',
      el('strong', '', 'The sender is offline. Waiting for them to reconnect.'),
      note('The sender must be online to transfer files. Keep this tab open and your download will resume automatically.')
    )
  )
  setStatus('Waiting for sender', guestUI.statusPill, 'warn')
}

function handleGuestDropFiles(files) {
  if (!guestEngine) return inform('Waiting for connection to finish…')
  try {
    guestEngine.send(files)
    guestUI?.dropBox?.replaceChildren()
  } catch (e) {
    error(e)
  }
}

function renderGuestDropPrompt() {
  if (!guestUI) return
  guestUI.dropBox.replaceChildren(
    el('div', 'dropzone',
      el('h2', '', 'Send files to requester'),
      note('Select or drop files here to send them directly.'),
      primary('Select Files', () => pick('files', 'guest-drop'))
    )
  )
}

function onGuestTransferState(s) {
  if (!guestUI) return
  if (s.state === 'waiting' || s.state === 'ready') {
    setStatus('Ready to download', guestUI.statusPill, 'connected')
  } else if (s.state === 'transferring') {
    setStatus('Receiving files', guestUI.statusPill, 'connected')
  } else if (s.state === 'suspended') {
    setStatus('Connection interrupted. Reconnecting…', guestUI.statusPill, 'warn')
  } else if (s.state === 'completed') {
    setStatus('Transfer completed', guestUI.statusPill, 'connected')
  } else if (s.state === 'failed') {
    setStatus('Transfer failed', guestUI.statusPill, 'error')
  } else if (s.state === 'cancelled') {
    setStatus('Cancelled', guestUI.statusPill)
  }
}

function onHostTransferState(s) {
  if (!hostUI) return
  if (s.state === 'need-reselect') {
    needsReselect = true
    for (const p of peers.values()) {
      if (p.engine) p.waitingReselect = true
    }
    renderHostFiles()
    setStatus('Reselect files to resume', hostUI.statusPill, 'warn')
    return
  }
  if (s.state === 'waiting' || s.state === 'ready') {
    setStatus(peers.size ? 'Receiver connected' : 'Waiting for receiver', hostUI.statusPill, peers.size ? 'connected' : '')
  } else if (s.state === 'transferring') {
    renderHostFiles()
    setStatus('Sending files', hostUI.statusPill, 'connected')
  } else if (s.state === 'suspended') {
    setStatus('Connection interrupted. Reconnecting…', hostUI.statusPill, 'warn')
  } else if (s.state === 'completed') {
    renderHostFiles()
    setStatus('Transfer completed', hostUI.statusPill, 'connected')
  } else if (s.state === 'failed') {
    renderHostFiles()
    setStatus('Transfer failed', hostUI.statusPill, 'error')
  }
}

function recordHistory(h, deviceName) {
  if (!prefs.history) return
  save('history', [{ ...h, device: deviceName, at: Date.now() }, ...read('history', [])].slice(0, 150))
}

// Session event router
function onSessionEvent(kind, p = {}) {
  if (kind === 'invite') {
    renderInviteDetails(p).catch(error)
    setStatus('Waiting for receiver', hostUI?.statusPill)
    return
  }

  if (kind === 'resumed-host') {
    currentInvite = {
      token: p.token,
      code: p.code,
      hostSecret: currentInvite?.hostSecret || ssRead(HOST_SESSION_KEY, {})?.hostSecret,
      expires: p.expires,
      hasPassword: p.hasPassword,
      requireApproval: p.requireApproval,
      oneTime: p.oneTime,
      max: p.max
    }
    hostSettings.requireApproval = !!p.requireApproval
    hostSettings.oneTime = !!p.oneTime
    hostSettings.max = p.max || 8
    renderInviteDetails(currentInvite).catch(error)
    setStatus(p.guests?.some(g => g.approved) ? 'Reconnecting to receiver…' : 'Waiting for receiver', hostUI?.statusPill)
    return
  }

  if (kind === 'settings-updated') {
    if (currentInvite) {
      Object.assign(currentInvite, {
        expires: p.expires,
        hasPassword: p.hasPassword,
        requireApproval: p.requireApproval,
        oneTime: p.oneTime,
        max: p.max
      })
      persistHostSession()
    }
    return
  }

  if (kind === 'joined') {
    if (p.token && !receiveToken) {
      receiveToken = p.token
      history.replaceState(null, '', '/#' + p.token)
    }
    if (receiveToken) persistGuestSession({ guestId: p.id, guestSecret: p.guestSecret })
    guestUI?.passwordBox?.replaceChildren()
    if (!p.hostOnline) {
      guestHostOnline = false
      showGuestOfflineBanner(true)
    } else {
      guestHostOnline = true
      showGuestOfflineBanner(false)
      setStatus(p.requireApproval ? 'Waiting for sender approval' : 'Connecting…', guestUI?.statusPill)
    }
    return
  }

  if (kind === 'resumed-guest') {
    guestUI?.passwordBox?.replaceChildren()
    guestHostOnline = !!p.hostOnline
    if (!p.hostOnline) showGuestOfflineBanner(true)
    else showGuestOfflineBanner(false)
    return
  }

  if (kind === 'password-required') {
    showGuestPasswordPrompt()
    return
  }

  if (kind === 'host-offline') {
    guestHostOnline = false
    const hasOpenChannel = [...peers.values()].some(x => x.channel?.readyState === 'open')
    if (!hasOpenChannel) {
      guestEngine?.suspend('The sender is offline. Waiting for them to reconnect.')
      showGuestOfflineBanner(true)
    }
    return
  }

  if (kind === 'host-online') {
    guestHostOnline = true
    showGuestOfflineBanner(false)
    setStatus('Connecting…', guestUI?.statusPill)
    return
  }

  if (kind === 'guest-offline') {
    const peer = peers.get(p.id)
    if (peer) {
      peer.engine?.suspend('Connection interrupted. Reconnecting…')
      setStatus('Receiver reconnecting…', hostUI?.statusPill, 'warn')
    }
    return
  }

  if (kind === 'reconnecting') {
    if (activeRole === 'host' && hostUI) {
      setStatus('Connection interrupted. Reconnecting…', hostUI.statusPill, 'warn')
    } else if (activeRole === 'guest' && guestUI) {
      const hasOpenChannel = [...peers.values()].some(x => x.channel?.readyState === 'open')
      if (!hasOpenChannel) setStatus('Connection interrupted. Reconnecting…', guestUI.statusPill, 'warn')
    }
    return
  }

  if (kind === 'reconnect-failed') {
    const box = activeRole === 'host' ? hostUI?.bannerBox : guestUI?.bannerBox
    const pill = activeRole === 'host' ? hostUI?.statusPill : guestUI?.statusPill
    setStatus('Connection interrupted', pill, 'error')
    if (box) {
      box.replaceChildren(
        el('div', 'banner-warn row',
          el('span', '', 'Connection lost. Check your internet connection.'),
          primary('Retry', () => {
            box.replaceChildren()
            session?.retry()
          })
        )
      )
    }
    return
  }

  if (kind === 'request') {
    if (!hostUI) return
    const card = el(
      'div',
      'banner-info row',
      el('span', '', p.name + ' (' + p.type + ') wants to download'),
      primary('Approve', () => { session.approve(p.id); card.remove(); cards.delete(p.id) }),
      btn('Decline', () => { session.reject(p.id); card.remove(); cards.delete(p.id) })
    )
    cards.get(p.id)?.remove()
    cards.set(p.id, card)
    hostUI.requestsBox.append(card)
    setStatus('Approval requested', hostUI.statusPill, 'warn')
    return
  }

  if (kind === 'status') {
    const peer = peers.get(p.id)
    if (peer) peer.route = p.message
    if (p.message && p.message.includes('Reconnecting')) {
      if (activeRole === 'guest') {
        if (!guestHostOnline) {
          guestEngine?.suspend('The sender is offline. Waiting for them to reconnect.')
          setStatus('Waiting for sender', guestUI?.statusPill, 'warn')
        } else {
          guestEngine?.suspend('Connection interrupted. Reconnecting…')
          setStatus('Connection interrupted. Reconnecting…', guestUI?.statusPill, 'warn')
        }
      } else {
        peer?.engine?.suspend('Connection interrupted. Reconnecting…')
        setStatus('Connection interrupted. Reconnecting…', hostUI?.statusPill, 'warn')
      }
    }
    return
  }

  if (kind === 'error') {
    if (p.code === 'INVALID_PASSWORD') {
      showGuestPasswordPrompt(p.message || 'Incorrect password.')
      return
    }
    if (['EXPIRED', 'REVOKED', 'USED', 'AUTH_FAILED', 'NOT_FOUND', 'CANCELLED'].includes(p.code)) {
      if (activeRole === 'host') clearHostSession()
      if (activeRole === 'guest') clearGuestSession()
    }
    const pill = activeRole === 'host' ? hostUI?.statusPill : guestUI?.statusPill
    const box = activeRole === 'host' ? hostUI?.bannerBox : guestUI?.bannerBox
    setStatus(p.code === 'EXPIRED' ? 'Sharing link expired' : 'Unavailable', pill, 'error')
    if (box) {
      box.replaceChildren(
        el('div', 'banner-warn stack',
          el('strong', '', p.message || 'Sharing session unavailable.'),
          row(primary('Back to Home', () => {
            session?.close()
            session = null
            activeRole = null
            history.replaceState(null, '', '/')
            location.replace(location.origin + '/')
          }))
        )
      )
    } else {
      inform(p.message || 'Session unavailable.')
    }
    return
  }

  if (kind === 'left') {
    cards.get(p.id)?.remove()
    cards.delete(p.id)
    const peer = peers.get(p.id)
    if (peer) {
      if (activeRole === 'guest' && peer.engine === guestEngine) guestEngine = null
      peer.engine?.close()
      peers.delete(p.id)
    }
    if (activeRole === 'host' && hostUI) {
      setStatus(peers.size ? 'Receiver connected' : 'Waiting for receiver', hostUI.statusPill, peers.size ? 'connected' : '')
    }
    return
  }

  if (kind !== 'peer') return

  // Peer connected or reconnected!
  if (activeRole === 'host') {
    onHostPeer(p)
  } else {
    onGuestPeer(p)
  }
}

function onHostPeer(p) {
  const existing = peers.get(p.id)
  if (existing) {
    existing.pc = p.pc
    existing.channel = p.channel
    existing.sas = p.sas
    existing.engine?.attach(p.channel, p.pc)
    setStatus('Receiver connected', hostUI?.statusPill, 'connected')
    renderVerifyCodes()
    return
  }

  peers.set(p.id, p)
  setStatus('Receiver connected', hostUI?.statusPill, 'connected')
  renderVerifyCodes()

  const sessionKey = (currentInvite?.token || 'host') + ':' + p.id
  const engine = setup(
    p.channel,
    hostUI.transfersBox,
    f => handleReceivedFile(f, hostUI.transfersBox),
    h => recordHistory(h, p.name),
    p.pc,
    {
      sessionKey,
      onStateChange: s => {
        p.transferStarted = !!(s.started && !s.ended)
        onHostTransferState(s)
      },
      onNeedReselect: () => {
        p.waitingReselect = true
        needsReselect = true
        renderHostFiles()
      }
    }
  )
  p.engine = engine

  if (prefs.identity) {
    authenticate(p, true, () => {}, () => {})
  }

  if (activeMode === 'send') {
    const savedTxOut = ssRead('beam:tx-out:' + sessionKey, null)
    if (selected.length && savedTxOut) {
      try {
        engine.restoreOffer(savedTxOut)
        engine.provideFiles(selected)
      } catch (e) { error(e) }
    } else if (selected.length) {
      try { engine.send(selected) } catch (e) { error(e) }
    } else if (needsReselect && restoredMetas.length) {
      p.waitingReselect = true
      try { engine.restoreOffer(restoredMetas) } catch (e) { error(e) }
    }
  }
}

function onGuestPeer(p) {
  const existing = peers.get(p.id)
  peers.set(p.id, p)
  guestHostOnline = true
  showGuestOfflineBanner(false)
  guestUI?.passwordBox?.replaceChildren()

  if (guestUI?.detailsEl) {
    const pre = guestUI.detailsEl.querySelector('p')
    if (pre) pre.textContent = 'Encrypted direct connection · Security code: ' + p.sas
  }

  if (existing && guestEngine) {
    guestEngine.attach(p.channel, p.pc)
    setStatus('Connected', guestUI?.statusPill, 'connected')
    return
  }

  if (guestEngine) {
    guestEngine.attach(p.channel, p.pc)
  } else {
    guestEngine = setup(
      p.channel,
      guestUI.transferRoot,
      (f, meta) => handleReceivedFile(f, guestUI.receivedRoot, meta),
      h => recordHistory(h, p.name || 'Sender'),
      p.pc,
      {
        sessionKey: receiveToken || p.id,
        onStateChange: s => onGuestTransferState(s)
      }
    )
  }
  p.engine = guestEngine

  if (prefs.identity) {
    authenticate(p, false, () => {}, () => {})
  }

  if (p.mode === 'drop') {
    activeMode = 'drop'
    setStatus('Ready to send files', guestUI?.statusPill, 'connected')
    renderGuestDropPrompt()
  } else {
    setStatus('Connected', guestUI?.statusPill, 'connected')
  }
}

// Received file preview & single-click auto-download
function triggerBrowserDownload(url, filename) {
  autoDownloadQueue = autoDownloadQueue.then(() => new Promise(resolve => {
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.style.display = 'none'
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(resolve, 160)
  }))
}

function handleReceivedFile(file, root, meta = {}) {
  if (!meta.restored && file.kind === 'file') {
    const dlUrl = URL.createObjectURL(file)
    triggerBrowserDownload(dlUrl, file.name)
    setTimeout(() => URL.revokeObjectURL(dlUrl), 60000)
  }
  preview(file, root)
}

function preview(file, root) {
  if (results.size >= 200) throw Error('Dismiss older files before receiving more.')
  const url = URL.createObjectURL(file)
  const card = el('article', 'stack', note(file.path + ' · ' + bytes(file.size)))
  const controls = row(
    link('Save a copy', url, file.name),
    btn('Dismiss', () => {
      card.remove()
      URL.revokeObjectURL(url)
      file.release()
      results.delete(file)
      if (!root.querySelector('article')) root.replaceChildren()
    })
  )
  results.set(file, root)
  card.append(controls)
  root.prepend(card)

  const ext = file.name.split('.').pop().toLowerCase()
  if (file.size <= 1048576 && (['text', 'link'].includes(file.kind) || ['txt', 'json', 'md', 'csv'].includes(ext))) {
    file.text().then(t => {
      card.append(el('pre', '', t))
      controls.prepend(btn('Copy', () => copy(t)))
      if (navigator.share) controls.append(btn('Share text', () => navigator.share({ text: t })))
      if (file.kind === 'link') {
        try {
          const u = new URL(t)
          if (['https:', 'http:'].includes(u.protocol) && !u.username && !u.password) {
            controls.append(link('Open ' + u.host, u.href))
          }
        } catch {}
      }
    })
  } else {
    const tag = ['png', 'gif', 'jpg', 'jpeg', 'webp', 'avif'].includes(ext)
      ? 'img'
      : ['mp4', 'webm', 'mov'].includes(ext)
        ? 'video'
        : ['ogg', 'mp3', 'wav', 'm4a'].includes(ext)
          ? 'audio'
          : ext === 'pdf'
            ? 'iframe'
            : null
    if (tag) {
      controls.prepend(btn('Preview', () => {
        const media = el(tag)
        if (tag === 'iframe') {
          media.setAttribute('sandbox', '')
          media.title = 'Isolated PDF preview'
          media.src = URL.createObjectURL(file.slice(0, file.size, 'application/pdf'))
          modal.addEventListener('close', () => URL.revokeObjectURL(media.src), { once: true })
        } else {
          media.src = url
          media.controls = true
          media.alt = file.name
        }
        const box = el('div', 'viewer', media)
        dialog(
          file.name,
          box,
          row(
            ...(tag === 'img' ? [btn('Zoom', () => media.classList.toggle('zoom'))] : []),
            ...(box.requestFullscreen ? [btn('Full screen', () => box.requestFullscreen())] : [])
          ),
          note('If preview is unavailable, save a copy to view locally.')
        )
        modal.addEventListener('close', () => media.remove(), { once: true })
      }))
    }
  }

  if (!root.querySelector('.archive')) {
    root.append(btn('Save all as ZIP', async () => {
      const list = [...results].filter(([, r]) => r === root).map(([f]) => f)
      if (list.reduce((n, f) => n + f.size, 0) > 16 * 1048576) {
        return inform('ZIP export is limited to 16 MiB. Save files individually.')
      }
      const entries = Object.create(null)
      for (const f of list) {
        if (Object.hasOwn(entries, f.path) || f.path.split('/').some(p => ['__proto__', 'constructor', 'prototype'].includes(p))) {
          throw Error('Save duplicate or reserved paths individually.')
        }
        entries[f.path] = new Uint8Array(await f.arrayBuffer())
      }
      const href = URL.createObjectURL(new Blob([BeamLib.zipSync(entries, { level: 0 })]))
      link('', href, 'Beam.zip').click()
      setTimeout(() => URL.revokeObjectURL(href), 60000)
    }, 'archive secondary'))
  }
}

// Wire action buttons & dropzone
const actions = {
  settings,
  help,
  more: moreMenu,
  history: historyView,
  receive: () => joinDialog(),
  theme: () => dialog('Theme', row(...['system', 'light', 'dark'].map(v =>
    btn(v[0].toUpperCase() + v.slice(1), () => {
      prefs.theme = v
      save('settings', prefs)
      applyTheme()
      modal.close()
    }, prefs.theme === v ? 'primary' : 'secondary')
  )))
}

document.querySelectorAll('[data-action]').forEach(b => {
  const k = b.dataset.action
  b.onclick = () => Promise.resolve().then(actions[k] || (() => choose(k))).catch(error)
})

const dropzone = $('#dropzone')
if (dropzone) {
  dropzone.addEventListener('click', e => {
    if (e.target.closest('button, a')) return
    pick('files')
  })
}

async function walk(entry, files) {
  if (files.length >= 100) return
  if (entry.isFile) {
    const f = await new Promise((ok, no) => entry.file(ok, no))
    f.path = entry.fullPath.slice(1)
    files.push(f)
  } else {
    const reader = entry.createReader()
    while (files.length < 100) {
      const batch = await new Promise((ok, no) => reader.readEntries(ok, no))
      if (!batch.length) break
      for (const child of batch) await walk(child, files)
    }
  }
}

document.ondragover = e => {
  e.preventDefault()
  document.body.classList.add('dragging')
  dropzone?.classList.add('drag-over')
}
document.ondragleave = e => {
  if (e.relatedTarget === null) {
    document.body.classList.remove('dragging')
    dropzone?.classList.remove('drag-over')
  }
}
document.ondrop = async e => {
  e.preventDefault()
  document.body.classList.remove('dragging')
  dropzone?.classList.remove('drag-over')
  if (activeRole === 'host' && hasAnyTransferStarted()) {
    return inform('Wait for the active transfer to finish before adding files.')
  }
  const entries = [...(e.dataTransfer?.items || [])].map(i => i.webkitGetAsEntry?.()).filter(Boolean)
  if (!entries.length) return addSenderFiles([...(e.dataTransfer?.files || [])])
  const files = []
  try {
    for (const item of entries) await walk(item, files)
    addSenderFiles(files)
    if (files.length === 100) inform('Batch limit reached (100 files).')
  } catch (err) {
    error(err)
  }
}

// URL hash & session restoration on startup
function restoreHostFromStorage() {
  const saved = ssRead(HOST_SESSION_KEY, null)
  if (!saved || !saved.token || !saved.hostSecret) return false
  if (saved.expires && saved.expires <= Date.now()) {
    clearHostSession()
    return false
  }
  activeRole = 'host'
  activeMode = saved.mode || 'send'
  currentInvite = {
    token: saved.token,
    code: saved.code,
    hostSecret: saved.hostSecret,
    expires: saved.expires,
    hasPassword: !!saved.hasPassword,
    requireApproval: !!saved.requireApproval,
    oneTime: !!saved.oneTime,
    max: saved.max || 8
  }
  hostSettings = {
    password: '',
    requireApproval: !!saved.requireApproval,
    oneTime: !!saved.oneTime,
    minutes: saved.minutes || 15,
    max: saved.max || 8,
    showVerify: !!saved.showVerify
  }
  restoredMetas = Array.isArray(saved.files) ? saved.files : []
  inlinePayloads = saved.inlinePayloads || {}

  // Reconstruct inline text/link shares without requiring reselection!
  const reconstructed = []
  let allInline = activeMode === 'send' && restoredMetas.length > 0
  for (let i = 0; i < restoredMetas.length; i++) {
    const inline = inlinePayloads[i]
    if (inline && typeof inline.text === 'string') {
      const f = new File([inline.text], inline.name || restoredMetas[i].name, { type: inline.type || 'text/plain' })
      f.kind = inline.kind || restoredMetas[i].kind
      f.path = restoredMetas[i].path
      f._inlineText = inline.text
      reconstructed[i] = f
    } else {
      allInline = false
    }
  }
  if (allInline) {
    selected = reconstructed
    restoredInline = []
    needsReselect = false
  } else {
    selected = []
    restoredInline = reconstructed
    needsReselect = activeMode === 'send' && restoredMetas.length > 0
  }

  buildHostWorkspace(activeMode === 'drop' ? 'Request files' : 'Share files')
  renderInviteDetails(currentInvite).catch(() => {})
  session = connect({
    token: saved.token,
    hostSecret: saved.hostSecret,
    mode: activeMode,
    name: prefs.name,
    type: deviceType
  }, onSessionEvent)
  return true
}

function openFragment() {
  const hash = location.hash.slice(1)
  if (!hash) return false
  if (hash.startsWith('share=')) {
    history.replaceState(null, '', '/')
    if (session) return inform('Finish your current share before opening shared text.')
    try {
      if (hash.length > 200000) throw Error()
      const text = decodeURIComponent(hash.slice(6))
      if (text.length > 16000) throw Error()
      editor('text', text)
    } catch {
      inform('Invalid or oversized shared text')
    }
    return true
  }
  if (/^[a-f0-9]{48}$/.test(hash)) {
    if (session && receiveToken === hash) return true
    if (session) {
      session.close()
      session = null
      peers.clear()
    }
    startGuestSession({ token: hash })
    return true
  }
  inform('Invalid sharing link')
  return false
}

window.addEventListener('hashchange', openFragment)

if (!window.RTCPeerConnection || !isSecureContext) {
  status.textContent = 'Sharing unavailable'
  home.prepend(note('This browser needs WebRTC and a secure connection. Open Beam over HTTPS or localhost.'))
  for (const b of home.querySelectorAll('button')) b.disabled = true
} else {
  if (!openFragment()) {
    restoreHostFromStorage()
  }
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(r => {
    if (r.waiting) inform('Update ready. Refresh after sharing.')
    r.onupdatefound = () => {
      const sw = r.installing
      sw.onstatechange = () => {
        if (sw.state === 'installed' && navigator.serviceWorker.controller) {
          inform('Update ready. Refresh after sharing.')
        }
      }
    }
  }).catch(() => {})
}

window.onoffline = () => setStatus('Connection interrupted. Reconnecting…', activeRole === 'host' ? hostUI?.statusPill : guestUI?.statusPill, 'warn')
window.ononline = () => {
  if (session) session.retry()
  else setStatus('Ready')
}
if (!navigator.onLine) window.onoffline()
