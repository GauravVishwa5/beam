const http = require('node:http')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { WebSocketServer } = require('ws')
const env = process.env
const path = require('node:path')

const assets = new Map([
  ['index.html', fs.readFileSync(path.join(__dirname, 'index.html'))],
  ['identity.js', fs.readFileSync(path.join(__dirname, 'identity.js'))],
  ['app.js', fs.readFileSync(path.join(__dirname, 'client.js'))],
  ['network.js', fs.readFileSync(path.join(__dirname, 'network.js'))],
  ['transfer.js', fs.readFileSync(path.join(__dirname, 'transfer.js'))],
  ['style.css', fs.readFileSync(path.join(__dirname, 'style.css'))],
  ['sw.js', fs.readFileSync(path.join(__dirname, 'sw.js'))],
  ['manifest.webmanifest', fs.readFileSync(path.join(__dirname, 'manifest.webmanifest'))],
  ['icon.svg', fs.readFileSync(path.join(__dirname, 'icon.svg'))],
  ['icon192.png', fs.readFileSync(path.join(__dirname, 'icon192.png'))],
  ['icon512.png', fs.readFileSync(path.join(__dirname, 'icon512.png'))],
  ['vendor.js', fs.readFileSync(path.join(__dirname, 'vendor.js'))],
  ['privacy.html', fs.readFileSync(path.join(__dirname, 'privacy.html'))],
  ['faq.html', fs.readFileSync(path.join(__dirname, 'faq.html'))],
  ['features.html', fs.readFileSync(path.join(__dirname, 'features.html'))],
  ['robots.txt', fs.readFileSync(path.join(__dirname, 'robots.txt'))],
  ['sitemap.xml', fs.readFileSync(path.join(__dirname, 'sitemap.xml'))]
])

const types = {
  html: 'text/html',
  js: 'text/javascript',
  css: 'text/css',
  svg: 'image/svg+xml',
  png: 'image/png',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml; charset=utf-8'
}

const server = http.createServer((req, res) => {
  const reqPath = req.url.split('?')[0]
  const name = reqPath === '/' ? 'index.html' : reqPath.slice(1)
  if (!['HEAD', 'GET'].includes(req.method) || !reqPath.startsWith('/') || !assets.has(name)) {
    return res.writeHead(404).end()
  }
  const bytes = assets.get(name)
  const cache = name === 'sitemap.xml' || name === 'robots.txt' ? 'public, max-age=3600' : 'no-store'
  res.writeHead(200, {
    'Content-Type': types[name.split('.').pop()],
    'Cache-Control': cache,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src blob:; worker-src 'self' blob:; frame-src blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  })
  res.end(bytes)
})

const origins = env.BEAM_ORIGIN?.split(',') || ['http://localhost', 'http://127.0.0.1', 'http://[::1]'].map(url => url + ':' + (env.PORT || 8790))
if (env.VERCEL && !env.BEAM_ORIGIN) {
  origins.push('https://beam-umber-nine.vercel.app')
  for (const host of [env.VERCEL_URL, env.VERCEL_PROJECT_PRODUCTION_URL]) {
    if (host) origins.push('https://' + host)
  }
}

const rooms = new Map()
const pins = new Map()
const budgets = new Map()
const used = new Uint8Array(1000000)

function issuePin() {
  for (let n = 0; n < 100; n++) {
    const pin = crypto.randomInt(1000000)
    if (!used[pin]) {
      used[pin] = 1
      return String(pin).padStart(6, '0')
    }
  }
}

function allow(key, cap) {
  const now = Date.now()
  const deadline = Math.max(now, budgets.get(key) || 0) + 60000 / cap
  if (deadline > now + 60001 || budgets.size > 20000) return false
  budgets.set(key, deadline)
  return true
}

function ice() {
  const servers = []
  const stun = env.STUN_URLS ?? 'stun:stun.l.google.com:19302'
  if (stun) servers.push({ urls: stun.split(',') })
  if (env.TURN_SECRET && env.TURN_URLS) {
    const username = Math.ceil(Date.now() / 1000 + 900) + ':' + crypto.randomUUID()
    servers.push({
      urls: env.TURN_URLS.split(','),
      username,
      credential: crypto.createHmac('sha1', env.TURN_SECRET).update(username).digest('base64')
    })
  }
  return servers
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest()
}

function hashPassword(room, password) {
  return crypto.createHmac('sha256', room.secret).update(password).digest()
}

function send(s, event, data = {}) {
  if (!s || s.readyState !== 1) return
  if (s.bufferedAmount > 131072) return s.terminate()
  s.send(JSON.stringify({ event, ...data }))
}

function fail(s, message = 'Session unavailable. Check the code, link or password.', code = 'ERROR') {
  if (!s) return
  s.final = true
  send(s, 'error', { code, message })
  s.close(4001)
}

function validDevice(m) {
  return typeof m.name === 'string' && m.name.trim() && m.name.length <= 64 &&
    typeof m.type === 'string' && m.type.length <= 32
}

function roster(room) {
  if (room.mode !== 'room') return
  const live = [...room.guests.values()].filter(g => g.approved && g.ws && g.ws.readyState === 1)
  for (const guest of live) {
    send(guest.ws, 'roster', {
      participants: live.map(g => 'Guest ' + g.slot + (g === guest ? ' (you)' : ''))
    })
  }
}

function destroyRoom(room, message, code, includeHost = false) {
  clearTimeout(room.timeout)
  rooms.delete(room.token)
  pins.delete(room.code)
  const host = room.host
  room.host = null
  if (includeHost && host) {
    host.room = null
    fail(host, message, code)
  }
  for (const guest of room.guests.values()) {
    clearTimeout(guest.timeout)
    if (guest.ws) {
      guest.ws.room = null
      fail(guest.ws, message, code)
    }
  }
  room.guests.clear()
}

function scheduleExpiry(room) {
  clearTimeout(room.timeout)
  const delay = Math.max(0, room.expires - Date.now())
  room.timeout = setTimeout(() => {
    destroyRoom(room, 'Sharing link expired.', 'EXPIRED', true)
  }, delay)
}

function startApprovalTimeout(room, guest) {
  clearTimeout(guest.timeout)
  guest.timeout = setTimeout(() => {
    if (guest.approved) return
    room.guests.delete(guest.id)
    if (guest.ws) {
      guest.ws.room = null
      fail(guest.ws, 'Approval timed out.', 'TIMEOUT')
    }
    send(room.host, 'left', { id: guest.id })
  }, 90000)
}

function sendReadyPair(room, guest) {
  send(guest.ws, 'ready', { ...room.hostDevice, id: guest.id, mode: room.mode, iceServers: ice() })
  send(room.host, 'ready', { ...guest.device, id: guest.id, mode: room.mode, iceServers: ice() })
  roster(room)
}

function handleHost(s, m) {
  if (!validDevice(m)) return fail(s, 'Invalid device details.', 'INVALID_INPUT')
  const password = m.password === undefined ? '' : m.password
  if (typeof password !== 'string' || password.length > 128) {
    return fail(s, 'Invalid invitation settings.', 'INVALID_SETTINGS')
  }
  if (rooms.size >= 500 || !allow('host' + s.ip, 30)) {
    return fail(s, 'Too many sessions. Try again later.', 'RATE_LIMITED')
  }

  const mode = m.mode === undefined ? 'send' : m.mode
  const minutes = m.minutes === undefined ? 15 : m.minutes
  const requireApproval = m.requireApproval === undefined ? false : m.requireApproval
  const oneTime = m.oneTime === undefined ? false : m.oneTime
  const rawMax = m.max === undefined ? 8 : m.max

  if (!['send', 'drop', 'room'].includes(mode) ||
    !Number.isInteger(minutes) || minutes < 1 || minutes > 120 ||
    typeof requireApproval !== 'boolean' ||
    typeof oneTime !== 'boolean' ||
    !Number.isInteger(rawMax) || rawMax < 1 || rawMax > 8) {
    return fail(s, 'Invalid invitation settings.', 'INVALID_SETTINGS')
  }

  const max = oneTime ? 1 : rawMax
  const code = issuePin()
  if (!code) return fail(s, 'No available codes.', 'UNAVAILABLE')

  const token = crypto.randomBytes(24).toString('hex')
  const hostSecret = crypto.randomBytes(32).toString('hex')
  const expires = Date.now() + minutes * 60000
  const hasPassword = password.length > 0

  const room = {
    host: s,
    hostDevice: { name: m.name, type: m.type },
    hostSecretHash: sha256(hostSecret),
    hostDisconnectedAt: null,
    code,
    token,
    expires,
    secret: crypto.randomBytes(32),
    hasPassword,
    passwordHash: null,
    requireApproval,
    oneTime,
    max,
    remaining: max,
    mode,
    linkRevoked: false,
    nextSlot: 0,
    guests: new Map(),
    timeout: null
  }
  room.passwordHash = hashPassword(room, password)

  s.device = room.hostDevice
  s.room = room
  rooms.set(token, room)
  pins.set(code, room)
  scheduleExpiry(room)

  send(s, 'invite', {
    token,
    code,
    hostSecret,
    expires,
    hasPassword,
    requireApproval,
    oneTime,
    max
  })
}

function handleResumeHost(s, m) {
  if (!allow('resume' + s.ip, 20)) {
    return fail(s, 'Too many recovery attempts. Wait a minute.', 'RATE_LIMITED')
  }
  if (!validDevice(m) || typeof m.token !== 'string' || typeof m.hostSecret !== 'string') {
    return fail(s, 'Session expired or unavailable.', 'AUTH_FAILED')
  }
  const room = rooms.get(m.token)
  if (!room || room.expires <= Date.now() || !crypto.timingSafeEqual(room.hostSecretHash, sha256(m.hostSecret))) {
    return fail(s, 'Session expired or unavailable.', 'AUTH_FAILED')
  }

  const prevHost = room.host
  room.host = s
  room.hostDisconnectedAt = null
  s.room = room
  s.device = { name: m.name, type: m.type }
  room.hostDevice = s.device

  if (prevHost && prevHost !== s) {
    prevHost.room = null
    try { prevHost.close(4002) } catch {}
  }

  const guests = [...room.guests.values()].map(g => ({
    id: g.id,
    name: g.device.name,
    type: g.device.type,
    approved: g.approved
  }))

  send(s, 'resumed-host', {
    token: room.token,
    code: room.code,
    expires: room.expires,
    hasPassword: room.hasPassword,
    requireApproval: room.requireApproval,
    oneTime: room.oneTime,
    max: room.max,
    mode: room.mode,
    guests
  })

  for (const guest of room.guests.values()) {
    if (guest.ws && guest.ws.readyState === 1) {
      if (guest.approved) {
        send(guest.ws, 'host-online')
        sendReadyPair(room, guest)
      } else {
        startApprovalTimeout(room, guest)
        send(room.host, 'request', { ...guest.device, mode: room.mode, id: guest.id })
      }
    }
  }
}

function handleJoin(s, m) {
  if (!allow('join' + s.ip, 12) || !allow('global', 240)) {
    return fail(s, 'Too many attempts. Wait a minute.', 'RATE_LIMITED')
  }
  if (!validDevice(m)) return fail(s, 'Invalid device details.', 'INVALID_INPUT')
  const password = m.password === undefined ? '' : m.password
  if (typeof password !== 'string' || password.length > 128) {
    return fail(s, 'Invalid password format.', 'INVALID_INPUT')
  }
  if ((m.token !== undefined && typeof m.token !== 'string') ||
    (m.code !== undefined && typeof m.code !== 'string')) {
    return fail(s)
  }

  const room = m.token ? rooms.get(m.token) : (m.code ? pins.get(m.code) : undefined)
  if (!room || room.expires <= Date.now()) {
    return fail(s, 'Sharing link expired or unavailable.', 'EXPIRED')
  }
  if (room.linkRevoked) {
    return fail(s, 'Sharing link has been revoked.', 'REVOKED')
  }
  if (room.remaining <= 0) {
    return fail(s, room.oneTime ? 'This one-time link has already been used.' : 'Sharing link limit reached.', 'USED')
  }

  if (room.hasPassword) {
    if (!password) {
      clearTimeout(s.timeout)
      s.timeout = setTimeout(() => fail(s, 'Password entry timed out.', 'TIMEOUT'), 120000)
      send(s, 'password-required', { hasPassword: true })
      return
    }
    if (!crypto.timingSafeEqual(room.passwordHash, hashPassword(room, password))) {
      clearTimeout(s.timeout)
      s.timeout = setTimeout(() => fail(s, 'Password entry timed out.', 'TIMEOUT'), 120000)
      send(s, 'error', { code: 'INVALID_PASSWORD', message: 'Incorrect password.' })
      return
    }
  }

  if (room.guests.size >= 16) {
    return fail(s, 'Too many waiting guests.', 'ROOM_FULL')
  }

  clearTimeout(s.timeout)
  s.device = { name: m.name, type: m.type }

  const guestId = crypto.randomUUID()
  const guestSecret = crypto.randomBytes(32).toString('hex')
  const guest = {
    id: guestId,
    secretHash: sha256(guestSecret),
    ws: s,
    device: s.device,
    approved: false,
    slot: 0,
    timeout: null
  }

  room.guests.set(guestId, guest)
  s.id = guestId
  s.room = room

  const hostOnline = !!(room.host && room.host.readyState === 1)
  send(s, 'joined', {
    id: guestId,
    token: room.token,
    guestSecret,
    mode: room.mode,
    requireApproval: room.requireApproval,
    hostOnline
  })

  if (!room.requireApproval) {
    guest.approved = true
    guest.slot = ++room.nextSlot
    room.remaining--
    if (hostOnline) {
      sendReadyPair(room, guest)
    } else {
      send(guest.ws, 'host-offline')
    }
  } else if (hostOnline) {
    startApprovalTimeout(room, guest)
    send(room.host, 'request', { ...s.device, mode: room.mode, id: guestId })
    send(s, 'status', { id: guestId, message: 'Waiting for sender approval' })
  } else {
    send(s, 'host-offline')
  }
}

function handleResumeGuest(s, m) {
  if (!allow('resume' + s.ip, 20)) {
    return fail(s, 'Too many recovery attempts. Wait a minute.', 'RATE_LIMITED')
  }
  if (!validDevice(m) || typeof m.token !== 'string' || typeof m.guestId !== 'string' || typeof m.guestSecret !== 'string') {
    return fail(s, 'Session recovery denied.', 'AUTH_FAILED')
  }

  const room = rooms.get(m.token)
  if (!room || room.expires <= Date.now()) {
    return fail(s, 'Sharing link expired or unavailable.', 'EXPIRED')
  }

  const guest = room.guests.get(m.guestId)
  if (!guest || !crypto.timingSafeEqual(guest.secretHash, sha256(m.guestSecret))) {
    return fail(s, 'Session recovery denied.', 'AUTH_FAILED')
  }

  const prevWs = guest.ws
  guest.ws = s
  s.id = guest.id
  s.room = room
  s.device = { name: m.name, type: m.type }
  guest.device = s.device

  if (prevWs && prevWs !== s) {
    prevWs.room = null
    try { prevWs.close(4002) } catch {}
  }

  const hostOnline = !!(room.host && room.host.readyState === 1)
  send(s, 'resumed-guest', {
    id: guest.id,
    mode: room.mode,
    approved: guest.approved,
    hostOnline
  })

  if (guest.approved) {
    if (hostOnline) {
      sendReadyPair(room, guest)
    } else {
      send(guest.ws, 'host-offline')
    }
  } else if (hostOnline) {
    startApprovalTimeout(room, guest)
    send(room.host, 'request', { ...guest.device, mode: room.mode, id: guest.id })
  } else {
    send(guest.ws, 'host-offline')
  }
}

function handleUpdateSettings(s, room, m) {
  if (m.password !== undefined && (typeof m.password !== 'string' || m.password.length > 128)) {
    return send(s, 'error', { code: 'INVALID_SETTINGS', message: 'Invalid password setting.' })
  }
  if (m.requireApproval !== undefined && typeof m.requireApproval !== 'boolean') {
    return send(s, 'error', { code: 'INVALID_SETTINGS', message: 'Invalid approval setting.' })
  }
  if (m.oneTime !== undefined && typeof m.oneTime !== 'boolean') {
    return send(s, 'error', { code: 'INVALID_SETTINGS', message: 'Invalid one-time setting.' })
  }
  if (m.minutes !== undefined && (!Number.isInteger(m.minutes) || m.minutes < 1 || m.minutes > 120)) {
    return send(s, 'error', { code: 'INVALID_SETTINGS', message: 'Invalid duration setting.' })
  }
  if (m.max !== undefined && (!Number.isInteger(m.max) || m.max < 1 || m.max > 8)) {
    return send(s, 'error', { code: 'INVALID_SETTINGS', message: 'Invalid limit setting.' })
  }

  if (m.password !== undefined) {
    room.hasPassword = m.password.length > 0
    room.passwordHash = hashPassword(room, m.password)
  }
  if (m.requireApproval !== undefined) {
    room.requireApproval = m.requireApproval
  }
  if (m.oneTime !== undefined) {
    room.oneTime = m.oneTime
  }
  if (m.minutes !== undefined) {
    room.expires = Date.now() + m.minutes * 60000
    scheduleExpiry(room)
  }
  if (m.max !== undefined) {
    room.max = m.max
  }

  const approvedCount = room.nextSlot
  if (room.oneTime) {
    room.max = 1
    room.remaining = room.linkRevoked ? 0 : Math.max(0, 1 - approvedCount)
  } else {
    room.remaining = room.linkRevoked ? 0 : Math.max(0, room.max - approvedCount)
  }

  send(s, 'settings-updated', {
    expires: room.expires,
    hasPassword: room.hasPassword,
    requireApproval: room.requireApproval,
    oneTime: room.oneTime,
    max: room.max
  })
}

function register(s, m) {
  if (m.event === 'host') return handleHost(s, m)
  if (m.event === 'resume-host') return handleResumeHost(s, m)
  if (m.event === 'join') return handleJoin(s, m)
  if (m.event === 'resume-guest') return handleResumeGuest(s, m)
  fail(s)
}

function route(s, m) {
  if (!m || typeof m !== 'object') return fail(s)
  if (!s.room) return register(s, m)

  const room = s.room
  const isHost = s === room.host

  if (isHost && m.event === 'update-settings') {
    return handleUpdateSettings(s, room, m)
  }

  if (isHost && m.event === 'revoke') {
    room.linkRevoked = true
    room.remaining = 0
    pins.delete(room.code)
    for (const [id, g] of room.guests.entries()) {
      if (!g.approved) {
        clearTimeout(g.timeout)
        room.guests.delete(id)
        if (g.ws) {
          g.ws.room = null
          fail(g.ws, 'Invitation revoked.', 'REVOKED')
        }
      }
    }
    send(s, 'status', { message: 'Invitation revoked. Connected devices can keep sharing.' })
    return
  }

  if (isHost && m.event === 'cancel') {
    destroyRoom(room, 'Sender cancelled sharing.', 'CANCELLED', false)
    s.final = true
    s.room = null
    if (s.readyState === 1) s.close(4000)
    return
  }

  const guest = isHost ? room.guests.get(m.id) : room.guests.get(s.id)
  if (!guest) return

  const id = guest.id
  if (isHost && m.event === 'approve' && !guest.approved && room.remaining > 0 && room.expires > Date.now()) {
    guest.approved = true
    guest.slot = ++room.nextSlot
    clearTimeout(guest.timeout)
    room.remaining--
    if (guest.ws && guest.ws.readyState === 1) {
      sendReadyPair(room, guest)
    }
    if (room.remaining === 0) {
      for (const [otherId, other] of room.guests.entries()) {
        if (!other.approved) {
          clearTimeout(other.timeout)
          room.guests.delete(otherId)
          if (other.ws) {
            other.ws.room = null
            fail(other.ws, 'Invitation already used.', 'USED')
          }
        }
      }
    }
  } else if (isHost && m.event === 'reject') {
    clearTimeout(guest.timeout)
    room.guests.delete(id)
    if (guest.ws) {
      guest.ws.room = null
      fail(guest.ws, 'Host closed the connection.', 'REJECTED')
    }
  } else if (guest.approved && m.event === 'signal') {
    const { description, candidate } = m
    if (description && (description.type !== (isHost ? 'offer' : 'answer') || typeof description.sdp !== 'string')) {
      return fail(s, 'Invalid signal.', 'INVALID_SIGNAL')
    }
    if (!description && typeof candidate?.candidate !== 'string') {
      return fail(s, 'Invalid signal.', 'INVALID_SIGNAL')
    }
    const target = isHost ? guest.ws : room.host
    if (target && target.readyState === 1) {
      send(target, 'signal', { id, description, candidate })
    }
  } else if (guest.approved && m.event === 'refresh' && allow('refresh' + s.ip, 20)) {
    send(s, 'config', { id, iceServers: ice() })
  }
}

const hub = new WebSocketServer({
  server,
  path: '/signal',
  maxPayload: 32768,
  verifyClient: ({ origin, req }) =>
    origins.includes(origin) && new URL(origin).host === req.headers.host && hub.clients.size < 1000
})

hub.on('connection', (s, req) => {
  s.ip = (env.TRUST_CLOUDFLARE === '1' && req.headers['cf-connecting-ip']) || req.socket.remoteAddress
  if (!allow('open' + s.ip, 90)) return s.terminate()

  const initial = setTimeout(() => s.terminate(), 10000)
  s.on('message', (data, binary) => {
    clearTimeout(initial)
    if (binary || !allow('msg' + s.ip, 1500)) return s.terminate()
    try {
      route(s, JSON.parse(data))
    } catch {
      fail(s)
    }
  })

  s.on('error', () => s.terminate())
  s.on('close', code => {
    clearTimeout(initial)
    clearTimeout(s.timeout)
    const room = s.room
    if (!room) return
    const final = s.final || code === 4000
    if (s === room.host) {
      if (final) {
        destroyRoom(room, 'Sender cancelled sharing.', 'CANCELLED', false)
      } else {
        room.host = null
        room.hostDisconnectedAt = Date.now()
        for (const guest of room.guests.values()) {
          if (!guest.approved) clearTimeout(guest.timeout)
          if (guest.ws && guest.ws.readyState === 1) {
            send(guest.ws, 'host-offline')
          }
        }
      }
    } else {
      const guest = room.guests.get(s.id)
      if (!guest) return
      if (guest.ws === s) guest.ws = null
      if (final) {
        clearTimeout(guest.timeout)
        room.guests.delete(s.id)
        roster(room)
        send(room.host, 'left', { id: s.id })
      } else {
        send(room.host, 'guest-offline', { id: s.id })
      }
    }
  })

  s.alive = true
  s.on('pong', () => { s.alive = true })
})

setInterval(() => {
  for (const [key, deadline] of budgets) {
    if (deadline < Date.now()) budgets.delete(key)
  }
  for (const s of hub.clients) {
    if (!s.alive) s.terminate()
    else {
      s.alive = false
      s.ping()
    }
  }
}, 25000).unref()

server.listen(env.PORT || 8790, env.HOST || '127.0.0.1')
