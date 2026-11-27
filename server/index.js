import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import db, {
  persist, flushPersist, resetDb, hashPassword, verifyPassword, id, token, isoNow,
  addBusinessDays, cityCoords, haversineKm, SERVICE_FEE_RATE, UPLOAD_DIR, DB_FILE,
} from './db.js';
import { hydrateFromSupabase } from './supabase.js';
import {
  authenticateAuthKitCode,
  confirmWorkosPasswordReset,
  getAuthKitAuthorizeUrl,
  getAuthKitUrls,
  getWorkosLogoutUrl,
  listWorkosRoles,
  medigigRoleFromWorkosRole,
  provisionWorkosAccount,
  rbacForMedigigRole,
  updateWorkosUserRbacRole,
  workosStatus,
} from './workos.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.PORT || 3003);
const IS_PROD = process.env.NODE_ENV === 'production';

// ── tiny .env loader (no dependency) ─────────────────────────────────────────
(function loadEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    process.env[key] = val;
  }
})();

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_COOKIE = 'medigig_session';
const IS_VERCEL = Boolean(process.env.VERCEL);
const revokedJtis = new Set();

const AI_PROVIDER = (process.env.AI_PROVIDER || 'zai').toLowerCase();
const AI_MODEL = process.env.AI_MODEL || 'glm-4.5';
const PROVIDERS = {
  zai: { base: process.env.ZAI_BASE_URL || 'https://api.z.ai/api/paas/v4', key: process.env.ZAI_API_KEY || '', model: AI_MODEL },
  openrouter: { base: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY || '', model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini' },
  cohere: { base: process.env.COHERE_BASE_URL || 'https://api.cohere.ai/compatibility/v1', key: process.env.COHERE_API_KEY || '', model: process.env.COHERE_MODEL || 'command-a-03-2025' },
};
const PROVIDER_ORDER = [AI_PROVIDER, ...Object.keys(PROVIDERS).filter((p) => p !== AI_PROVIDER)];

// ── helpers ──────────────────────────────────────────────────────────────────
const nowIso = () => new Date().toISOString();
const money = (cents) => Math.round(cents);
const today = () => new Date().toISOString().slice(0, 10);

function send(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function sendErr(res, status, message, extra = {}) {
  send(res, status, { error: message, ...extra });
}

function signJwt(payload, expiresInSec = 60 * 60 * 24 * 7) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const iat = Math.floor(Date.now() / 1000);
  const claims = Buffer.from(JSON.stringify({ ...payload, iat, exp: iat + expiresInSec })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${claims}`).digest('base64url');
  return `${header}.${claims}.${sig}`;
}

function verifyJwt(jwt) {
  if (!jwt || typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  const [header, claims, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`${header}.${claims}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8'));
    if (parsed.exp && parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function isHttpsRequest(req) {
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (xfProto === 'https') return true;
  if (req.socket?.encrypted) return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  return Boolean(host && !/^localhost(:|$)|^127\.0\.0\.1(:|$)/i.test(host));
}

function requestOriginUrl(req) {
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function appendSetCookie(res, cookieStr) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', cookieStr);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', [...prev, cookieStr]);
  else res.setHeader('Set-Cookie', [prev, cookieStr]);
}

function setSessionCookie(req, res, jwt, maxAgeSec = 60 * 60 * 24 * 7) {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE}=${encodeURIComponent(jwt)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    secure ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  appendSetCookie(res, attrs.join('; '));
}

function issueSession(user, req, res, extra = {}) {
  const jti = token();
  const rbac = rbacForMedigigRole(user.role);
  const h = findHirer(user.id);
  const jwt = signJwt({
    jti,
    sub: user.id,
    email: user.email,
    role: rbac.rbacRole,
    medigig_role: user.role,
    permissions: Array.isArray(extra.permissions) && extra.permissions.length ? extra.permissions : rbac.permissions,
    landing_path: rbac.landingPath,
    workos_user_id: user.workosUserId || null,
    workos_sid: extra.workosSessionId || null,
    org_id: extra.organizationId || h?.workosOrgId || null,
  });
  db.sessions.push({ token: jti, userId: user.id, createdAt: nowIso() });
  setSessionCookie(req, res, jwt);
  return { jwt, jti, rbac };
}

async function readBody(req, limit = 10 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
    return req.body;
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function publicUser(u) {
  if (!u) return null;
  const { passwordHash, ...rest } = u;
  const rbac = rbacForMedigigRole(u.role);
  return { ...rest, rbacRole: rbac.rbacRole };
}

function findUser(userId) {
  return db.users.find((u) => u.id === userId);
}

function findFreelancer(userId) {
  return db.freelancers.find((f) => f.userId === userId);
}

function findHirer(userId) {
  return db.hirers.find((h) => h.userId === userId);
}

function extractAuthToken(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return { raw: header.slice(7).trim(), via: 'bearer' };
  const cookies = parseCookies(req);
  if (cookies[SESSION_COOKIE]) return { raw: cookies[SESSION_COOKIE], via: 'cookie' };
  return { raw: '', via: 'none' };
}

function hasValidCsrfForCookieMutation(req) {
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const oHost = new URL(origin).host;
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    return Boolean(expectedHost && oHost === expectedHost);
  } catch {
    return false;
  }
}

function authContext(req) {
  const { raw, via } = extractAuthToken(req);
  if (!raw) return null;
  const claims = verifyJwt(raw);
  if (claims?.sub) {
    if (claims.jti && revokedJtis.has(claims.jti)) return null;
    if (claims.jti && !IS_VERCEL && !db.sessions.some((s) => s.token === claims.jti)) return null;
    const user = findUser(claims.sub);
    if (!user) return null;
    return { user, via, claims, rbac: rbacForMedigigRole(user.role) };
  }
  const session = db.sessions.find((s) => s.token === raw);
  if (!session) return null;
  const user = findUser(session.userId);
  if (!user) return null;
  return { user, via, claims: null, rbac: rbacForMedigigRole(user.role) };
}

function authUser(req) {
  return authContext(req)?.user || null;
}

function requireAuth(req, res) {
  const ctx = authContext(req);
  if (!ctx?.user) {
    sendErr(res, 401, 'Please sign in to continue.');
    return null;
  }
  const method = req.method || 'GET';
  if (ctx.via === 'cookie' && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !hasValidCsrfForCookieMutation(req)) {
    sendErr(res, 403, 'Missing CSRF verification header or matching origin.');
    return null;
  }
  return ctx.user;
}

function requireAdmin(req, res) {
  const user = requireAuth(req, res);
  if (!user) return null;
  const rbac = rbacForMedigigRole(user.role);
  if (rbac.rbacRole !== 'admin') {
    sendErr(res, 403, 'Access denied: admin role required.', {
      requiredRole: 'admin',
      actualRole: rbac.rbacRole,
      redirectTo: rbac.landingPath,
    });
    return null;
  }
  return user;
}

function walletSummary(userId) {
  const user = findUser(userId);
  const held = db.bookings
    .filter((b) => (b.hirerId === userId || b.freelancerId === userId) && b.escrowCents > 0 &&
      ['accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'disputed'].includes(b.status))
    .reduce((sum, b) => sum + (b.freelancerId === userId ? Math.round(b.rateCents * b.days) : b.escrowCents), 0);
  const escrowPending = db.bookings
    .filter((b) => b.freelancerId === userId && b.escrowCents > 0 && ['accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'disputed'].includes(b.status))
    .reduce((sum, b) => sum + Math.round(b.rateCents * b.days), 0);
  const escrowHeld = db.bookings
    .filter((b) => b.hirerId === userId && b.escrowCents > 0 && ['accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'disputed'].includes(b.status))
    .reduce((sum, b) => sum + b.escrowCents, 0);
  return {
    balanceCents: Math.max(0, Math.round(user?.walletCents || 0)),
    escrowCents: held,
    escrowPendingCents: escrowPending,
    escrowHeldCents: escrowHeld,
    totalEarnedCents: db.transactions.filter((t) => t.userId === userId && t.type === 'escrow_release').reduce((s, t) => s + t.amountCents, 0),
  };
}

function notify(userId, type, title, body, extra = {}) {
  const n = { id: id('ntf'), userId, type, title, body, read: false, createdAt: nowIso(), ...extra };
  db.notifications.unshift(n);
  persist();
  return n;
}

function tx(userId, type, amountCents, description, extra = {}) {
  const t = { id: id('txn'), userId, type, amountCents, status: 'complete', description, createdAt: nowIso(), ...extra };
  db.transactions.unshift(t);
  persist();
  return t;
}

function visitorOrigin(user, query) {
  const city = query.get('city') || findHirer(user?.id)?.city || user?.city || 'Johannesburg';
  return { city, coords: cityCoords(city) };
}

function freelancerCard(f, origin, viewerId) {
  const user = findUser(f.userId);
  if (!user) return null;
  const distance = haversineKm(origin.coords, [f.lat, f.lng]);
  const visibility = user.id === viewerId ? 'self' : 'public';
  return {
    userId: f.userId,
    name: user.name,
    initials: user.initials || initialsOf(user.name),
    avatarUrl: user.avatarUrl ?? undefined,
    profession: f.profession,
    specialty: f.specialty,
    city: f.city,
    distanceKm: distance,
    dailyRateCents: f.dailyRateCents,
    yearsExperience: f.yearsExperience,
    rating: f.rating,
    reviewsCount: f.reviewsCount,
    completedGigs: f.completedGigs,
    verified: f.verified && (f.certifications || []).some((c) => c.verified),
    available: (f.availableDates || []).includes(today()) || (f.availableDates || []).some((d) => d > today() && d <= addDays(today(), 7)),
    skills: f.skills || [],
    certifications: (f.certifications || []).map((c) => ({
      name: c.name,
      issuer: c.issuer,
      category: c.category,
      year: c.year,
      expiresAt: c.expiresAt,
      url: visibility === 'self' ? c.url : undefined,
      fileName: visibility === 'self' ? c.fileName : undefined,
      verified: c.verified,
    })),
    education: f.education || [],
    bio: f.bio,
    visibility,
    phone: visibility === 'self' ? user.phone : undefined,
  };
}

function addDays(dateIso, days) {
  const d = new Date(dateIso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function initialsOf(name = '') {
  return name.replace(/^(Dr\.?|Prof\.?)\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

function bookingConflicts(b, viewerId) {
  const activeStatuses = ['requested', 'pending_response', 'accepted', 'in_progress'];
  if (!activeStatuses.includes(b.status)) return [];
  return db.bookings
    .filter((other) => {
      if (other.id === b.id || !activeStatuses.includes(other.status)) return false;
      if (other.hirerId !== viewerId && other.freelancerId !== viewerId) return false;
      return other.dateStart <= b.dateEnd && other.dateEnd >= b.dateStart;
    })
    .map((o) => `${o.ref} (${o.dateStart})`);
}

function bookingView(b, viewerId) {
  const hirer = findUser(b.hirerId);
  const pro = findUser(b.freelancerId);
  const fl = findFreelancer(b.freelancerId);
  const isParticipant = viewerId === b.hirerId || viewerId === b.freelancerId;
  const maySeeAddress = isParticipant && ['accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'released', 'closed', 'disputed'].includes(b.status);
  const other = viewerId === b.hirerId ? pro : hirer;
  const counterpart = other
    ? {
        id: other.id,
        name: other.name,
        initials: other.initials || initialsOf(other.name),
        avatarUrl: other.avatarUrl ?? undefined,
        profession: viewerId === b.hirerId ? fl?.profession : findHirer(b.hirerId)?.practiceName || 'Hirer',
        specialty: fl?.specialty,
        rating: fl?.rating,
        reviewsCount: fl?.reviewsCount,
        verified: fl?.verified,
        phone: maySeeAddress ? other.phone : undefined,
        maskedPhone: '+27 87 550 0' + String(other.id).slice(-3).toUpperCase().replace(/[^0-9]/g, '4').padEnd(3, '4'),
      }
    : null;
  return {
    ...b,
    address: maySeeAddress ? b.location : `${b.city} · exact address after acceptance`,
    counterpart,
    canReview: isParticipant,
    invoiceNumber: `MG-INV-${String(b.ref || b.id).replace(/[^0-9A-Z]/gi, '')}`,
    conflicts: viewerId ? bookingConflicts(b, viewerId) : [],
    preShiftPack: b.preShiftPack || {
      title: `${b.city || 'Facility'} Pre-Shift Orientation Pack`,
      pdfUrl: '/docs/netcare-preshift-pack.pdf',
      checklist: ['Access gate & biometric tag steps reviewed', 'Ward EMR & infection control protocol read', 'Emergency codes (2222) & POPIA consent confirmed'],
    },
    timeTracking: b.timeTracking || { breaks: [], breakMinutes: 0 },
    messages: b.messages || [],
    expenses: b.expenses || [],
    atsStage: b.atsStage || (b.status === 'requested' ? 'screening' : 'placed'),
  };
}

// ── AI provider ──────────────────────────────────────────────────────────────
let aiLastOk = null;
async function callLLM(messages, maxTokens = 420) {
  for (const name of PROVIDER_ORDER) {
    const p = PROVIDERS[name];
    if (!p?.key) continue;
    try {
      const res = await fetch(`${p.base.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.key}` },
        body: JSON.stringify({ model: p.model, messages, temperature: 0.45, max_tokens: maxTokens }),
        signal: AbortSignal.timeout(16000),
      });
      if (!res.ok) {
        console.warn(`[ai] ${name} ${res.status}: ${(await res.text()).slice(0, 160)}`);
        continue;
      }
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (text) {
        aiLastOk = { provider: name, model: p.model, at: nowIso() };
        return { text, provider: name, model: p.model };
      }
    } catch (err) {
      console.warn(`[ai] ${name} failed: ${err?.message || err}`);
    }
  }
  return null;
}

function detectIntent(message = '') {
  const m = message.toLowerCase();
  if (/escrow|release|protect|refund|hold/.test(m)) return 'escrow';
  if (/earning|wallet|paid|payout|withdraw|balance|income/.test(m)) return 'earnings';
  if (/brief|shift|post|job description|cover/.test(m)) return 'brief';
  if (/find|search|match|need|looking for|hire|available|nurse|doctor|physio|radiographer|dentist|specialist|icu|paediatric|cardio/.test(m)) return 'find';
  return 'general';
}

function matchFreelancers(message, viewer) {
  const m = message.toLowerCase();
  const origin = visitorOrigin(viewer, new URLSearchParams());
  const words = m.split(/[^a-z]+/).filter((w) => w.length > 2);
  const results = db.freelancers
    .map((f) => ({ f, card: freelancerCard(f, origin, viewer?.id) }))
    .filter(({ card }) => !!card)
    .map(({ f, card }) => {
      const hay = `${card.name} ${card.profession} ${card.specialty} ${card.city} ${(card.skills || []).join(' ')}`.toLowerCase();
      let score = 0;
      for (const w of words) if (hay.includes(w)) score += w.length > 5 ? 3 : 1;
      if ((f.availableDates || []).includes(today())) score += 2;
      if (card.verified) score += 1;
      score += Math.min(card.rating, 5) * 0.4;
      return { ...card, score, availableToday: (f.availableDates || []).includes(today()) };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);
  return results;
}

function bookingSummary(user) {
  const mine = db.bookings.filter((b) => b.hirerId === user.id || b.freelancerId === user.id);
  const active = mine.filter((b) => ['requested', 'pending_response', 'accepted', 'in_progress', 'completed_by_pro', 'pending_release'].includes(b.status));
  const wallet = walletSummary(user.id);
  return { total: mine.length, active: active.length, wallet, upcoming: active.slice(0, 4).map((b) => ({ ref: b.ref, role: b.roleTitle, dates: b.dateStart === b.dateEnd ? b.dateStart : `${b.dateStart} → ${b.dateEnd}`, status: b.status })) };
}

const COPILOT_SYSTEM = `You are MediGig Copilot, the in-app assistant for a South African medical freelance marketplace.
You help hirers (clinics, hospitals, practices) find locum medical professionals and help freelancers find shifts and understand their wallet.
Rules:
- Be concise: 2-5 short sentences, warm and professional. South African English. Use ZAR (R).
- Never invent people, rates, dates or addresses. Only use the MATCHES and CONTEXT provided.
- Escrow: hirer funds are held by MediGig when a booking is confirmed, and released to the professional 5 business days after the hirer confirms completion.
- Addresses are private until a booking is accepted; browsing shows distance in km only.
- Never give clinical advice. This is a staffing product.
- If MATCHES are provided, mention the best one by name, rate and distance.
- Do not use markdown headings or bullet lists longer than 3 items.`;

function aiFallback(intent, message, matches, user) {
  const role = findHirer(user.id) ? 'hire' : findFreelancer(user.id) ? 'work' : 'both';
  if (intent === 'find' && matches.length) {
    const top = matches[0];
    return `I found ${matches.length} professional${matches.length > 1 ? 's' : ''} that fit. ${top.name} is ${top.distanceKm} km away — ${top.profession}${top.specialty ? ` · ${top.specialty}` : ''} at R${(top.dailyRateCents / 100).toLocaleString('en-ZA')}/day${top.verified ? ', certification verified' : ''}. Tap a card to view the full profile or start a booking.`;
  }
  if (intent === 'escrow') return 'MediGig holds the hirer\'s payment in escrow the moment a booking is confirmed. After the hirer confirms the job is complete, the professional is paid out 5 business days later. If a shift is declined or cancelled early, the funds return to the hirer.';
  if (intent === 'earnings' || intent === 'wallet') {
    const w = walletSummary(user.id);
    return `Your wallet balance is R${(w.balanceCents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2 })}${w.escrowPendingCents ? `, with R${(w.escrowPendingCents / 100).toLocaleString('en-ZA', { minimumFractionDigits: 2 })} still in escrow` : ''}. You can withdraw available funds to your bank account from the Wallet tab; escrow clears 5 business days after a hirer confirms completion.`;
  }
  if (intent === 'brief') return 'Tell me the profession, date and shift type and I\'ll draft a short shift brief you can paste into a post. For example: “ICU night shift, 2 nights, enrolled nurse, ventilator experience.”';
  if (role === 'hire') return 'I can match you with verified locums by profession, distance and day rate, draft a shift brief, or explain how escrow protects a booking. What do you need covered?';
  return 'I can find shifts near you, explain escrow and payouts, or summarise your MediGig wallet. What would you like to do?';
}

// ── API router ───────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = decodeURIComponent(url.pathname);
  const method = req.method || 'GET';

  // Strict origin CORS (no wildcard on credentialed endpoints)
  const reqOrigin = req.headers.origin;
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (reqOrigin) {
    try {
      const originHost = new URL(reqOrigin).host;
      if (originHost === hostHeader || /^localhost:(3000|5173)$/.test(originHost)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      }
    } catch {}
  }
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }

  try {
    if (IS_VERCEL && pathname.startsWith('/api')) {
      await hydrateFromSupabase(db);
    }

    // static uploads
    if (pathname.startsWith('/uploads/')) {
      const name = path.basename(pathname);
      const file = path.join(UPLOAD_DIR, name);
      if (!file.startsWith(UPLOAD_DIR) || !fs.existsSync(file)) return sendErr(res, 404, 'File not found');
      const ext = path.extname(file).toLowerCase();
      const mime = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }

    if (pathname === '/api/health') {
      return send(res, 200, {
        ok: true, service: 'medigig-za', version: '1.0.0', db: 'json', uptime: Math.round(process.uptime()),
        ai: { provider: AI_PROVIDER, model: AI_MODEL, configured: PROVIDER_ORDER.some((p) => PROVIDERS[p]?.key), lastOk: aiLastOk },
      });
    }

    if (pathname === '/api/demo/reset' && method === 'POST') {
      if (process.env.ALLOW_DEMO_RESET === 'false') return sendErr(res, 403, 'Demo reset disabled');
      resetDb();
      return send(res, 200, { ok: true, reset: true });
    }

    // ── auth ──────────────────────────────────────────────────────────────
    if (pathname === '/api/auth/register' && method === 'POST') {
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const phone = String(b.phone || '').trim();
      const password = String(b.password || '');
      const role = ['freelancer', 'hirer', 'both'].includes(b.role) ? b.role : 'freelancer';
      const city = String(b.city || '').trim() || (role === 'hirer' ? 'Johannesburg' : 'Cape Town');
      if (!name || name.length < 2) return sendErr(res, 400, 'Please enter your full name.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendErr(res, 400, 'Please enter a valid email address.');
      if (password.length < 8) return sendErr(res, 400, 'Password must be at least 8 characters.');
      if (phone && !/^\+?27?\s?\d[\d\s-]{7,}$/.test(phone)) return sendErr(res, 400, 'Please enter a valid South African mobile number.');
      if (db.users.some((u) => u.email === email)) return sendErr(res, 409, 'An account with that email already exists.');
      const user = {
        id: id('usr'), name, email, phone: phone || '', role, city, passwordHash: hashPassword(password),
        walletCents: 0, initials: initialsOf(name), verified: false, createdAt: nowIso(),
      };
      let hirerProfile = null;
      db.users.push(user);
      if (role === 'freelancer' || role === 'both') {
        db.freelancers.push({
          userId: user.id,
          profession: String(b.profession || 'General Practitioner').slice(0, 80),
          specialty: String(b.specialty || 'General Practice').slice(0, 80),
          yearsExperience: Math.max(0, Math.min(50, Number(b.yearsExperience) || 0)),
          dailyRateCents: Math.max(20000, Math.min(2000000, Math.round(Number(b.dailyRateCents) || 150000))),
          maxDistanceKm: Math.max(1, Math.min(300, Number(b.maxDistanceKm) || 40)),
          availableDates: [], skills: [], education: [],
          certifications: [], bio: '', rating: 0, reviewsCount: 0, completedGigs: 0, verified: false,
          city, lat: cityCoords(city)[0] + 0.01, lng: cityCoords(city)[1] + 0.01,
        });
      }
      if (role === 'hirer' || role === 'both') {
        hirerProfile = {
          userId: user.id,
          practiceName: String(b.practiceName || `${name} Practice`).slice(0, 120),
          practiceType: String(b.practiceType || 'Private Practice').slice(0, 60),
          registrationNumber: String(b.registrationNumber || '').slice(0, 60),
          contactPerson: String(b.contactPerson || name).slice(0, 80),
          city, address: city, staffCount: 0,
        };
        db.hirers.push(hirerProfile);
      }

      const workosRes = await provisionWorkosAccount({
        name,
        email,
        password,
        role,
        city,
        practiceName: hirerProfile?.practiceName || '',
        practiceType: hirerProfile?.practiceType || '',
        medigigUserId: user.id,
      }).catch(() => null);

      if (workosRes?.ok && workosRes.workosUserId) {
        user.workosUserId = workosRes.workosUserId;
        if (hirerProfile && workosRes.workosOrgId) {
          hirerProfile.workosOrgId = workosRes.workosOrgId;
        }
      }

      const session = issueSession(user, req, res);
      if (IS_VERCEL) await flushPersist();
      else persist();
      return send(res, 201, {
        token: session.jwt,
        user: publicUser(user),
        rbac: session.rbac,
        workos: {
          provisioned: Boolean(workosRes?.ok),
          userId: workosRes?.workosUserId || null,
          orgId: workosRes?.workosOrgId || null,
        },
      });
    }

    if (pathname === '/api/auth/login' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const user = db.users.find((u) => u.email === email);
      if (!user || !verifyPassword(String(b.password || ''), user.passwordHash)) {
        return sendErr(res, 401, 'Email or password is incorrect.');
      }
      const session = issueSession(user, req, res);
      persist();
      return send(res, 200, { token: session.jwt, user: publicUser(user), rbac: session.rbac });
    }

    if ((pathname === '/api/auth/workos/authorize' || pathname === '/api/auth/workos/initiate' || pathname === '/api/auth/workos/invite' || pathname === '/api/auth/workos/signup' || pathname === '/api/auth/workos/reset-password') && method === 'GET') {
      const origin = requestOriginUrl(req);
      const callbackUrl = `${origin}/api/auth/callback`;
      const invitationToken = url.searchParams.get('invitation_token') || '';
      const passwordResetToken = url.searchParams.get('token') || '';
      const loginHint = url.searchParams.get('login_hint') || '';
      const organizationId = url.searchParams.get('organization_id') || '';
      const screenHint = invitationToken || pathname === '/api/auth/workos/signup'
        ? 'sign-up'
        : (url.searchParams.get('screen_hint') === 'sign-up' ? 'sign-up' : 'sign-in');
      const stateJwt = signJwt({ nonce: token(), screenHint }, 600);
      const authUrl = getAuthKitAuthorizeUrl({
        redirectUri: callbackUrl,
        state: stateJwt,
        screenHint,
        invitationToken: invitationToken || undefined,
        loginHint: loginHint || undefined,
        organizationId: organizationId || undefined,
      });
      const hostedUrls = getAuthKitUrls();
      if (url.searchParams.get('format') === 'json') {
        return send(res, 200, {
          configured: Boolean(authUrl),
          url: authUrl,
          callbackUrl,
          initiateLoginUrl: `${origin}/api/auth/workos/authorize`,
          signOutUrl: `${origin}/`,
          ...hostedUrls,
        });
      }
      if (pathname === '/api/auth/workos/invite') {
        const dest = new URL(hostedUrls.inviteUrl);
        if (invitationToken) dest.searchParams.set('invitation_token', invitationToken);
        res.writeHead(302, { Location: dest.toString() });
        return res.end();
      }
      if (pathname === '/api/auth/workos/signup') {
        res.writeHead(302, { Location: hostedUrls.signUpUrl });
        return res.end();
      }
      if (pathname === '/api/auth/workos/reset-password') {
        const dest = new URL(hostedUrls.resetPasswordUrl);
        if (passwordResetToken) dest.searchParams.set('token', passwordResetToken);
        res.writeHead(302, { Location: dest.toString() });
        return res.end();
      }
      if (!authUrl) {
        return sendErr(res, 400, 'WorkOS AuthKit Redirect requires WORKOS_CLIENT_ID in environment secrets.', { callbackUrl });
      }
      res.writeHead(302, { Location: authUrl });
      return res.end();
    }

    if (pathname === '/api/auth/workos/reset-password' && method === 'POST') {
      const b = await readBody(req);
      const resReset = await confirmWorkosPasswordReset({
        token: String(b.token || '').trim(),
        newPassword: String(b.newPassword || ''),
      });
      if (!resReset.ok) return sendErr(res, 400, resReset.error || 'Could not reset password.');
      return send(res, 200, { ok: true, email: resReset.user?.email || null });
    }

    if (pathname === '/api/auth/callback' && method === 'GET') {
      const code = url.searchParams.get('code') || '';
      const state = url.searchParams.get('state') || '';
      if (!code || (state && !verifyJwt(state))) {
        res.writeHead(302, { Location: '/?auth_error=invalid_state' });
        return res.end();
      }
      const result = await authenticateAuthKitCode({ code });
      if (!result.ok || !result.user?.email) {
        res.writeHead(302, { Location: '/?auth_error=workos_exchange_failed' });
        return res.end();
      }
      const email = String(result.user.email).trim().toLowerCase();
      const targetMedigigRole = medigigRoleFromWorkosRole(result.rbacRole, 'freelancer');
      const fullName = [result.user.first_name, result.user.last_name].filter(Boolean).join(' ') || email.split('@')[0];
      let user = db.users.find((u) => u.email === email);
      if (!user) {
        user = {
          id: id('usr'),
          name: fullName,
          email,
          phone: '',
          role: targetMedigigRole,
          city: String(result.user.metadata?.city || 'Johannesburg'),
          passwordHash: hashPassword(crypto.randomBytes(16).toString('hex')),
          walletCents: 0,
          initials: initialsOf(fullName),
          verified: Boolean(result.user.email_verified),
          workosUserId: result.user.id,
          createdAt: nowIso(),
        };
        db.users.push(user);
      } else {
        if (result.user.id) user.workosUserId = result.user.id;
        if (result.user.email_verified) user.verified = true;
        if (result.rbacRole === 'admin') {
          if (user.role !== 'both') user.role = 'hirer';
        } else {
          user.role = 'freelancer';
        }
      }

      if ((user.role === 'freelancer' || user.role === 'both') && !findFreelancer(user.id)) {
        db.freelancers.push({
          userId: user.id, profession: 'General Practitioner', specialty: 'General Practice',
          yearsExperience: 0, dailyRateCents: 150000, maxDistanceKm: 40, availableDates: [],
          skills: [], education: [], certifications: [], bio: '', rating: 0, reviewsCount: 0,
          completedGigs: 0, verified: Boolean(user.verified), city: user.city,
          lat: cityCoords(user.city)[0] + 0.01, lng: cityCoords(user.city)[1] + 0.01,
        });
      }
      if (user.role === 'hirer' || user.role === 'both') {
        const existingHirer = findHirer(user.id);
        if (!existingHirer) {
          db.hirers.push({
            userId: user.id, practiceName: `${fullName} Practice`, practiceType: 'Private Practice',
            registrationNumber: '', contactPerson: fullName, city: user.city, address: user.city,
            staffCount: 1, workosOrgId: result.organizationId || undefined,
          });
        } else if (result.organizationId) {
          existingHirer.workosOrgId = result.organizationId;
        }
      }

      const session = issueSession(user, req, res, {
        workosSessionId: result.workosSessionId,
        organizationId: result.organizationId,
        permissions: result.permissions,
      });
      if (IS_VERCEL) await flushPersist();
      else persist();
      res.writeHead(302, { Location: session.rbac.landingPath });
      return res.end();
    }

    if (pathname === '/api/auth/logout' && method === 'POST') {
      const ctx = authContext(req);
      if (ctx?.via === 'cookie' && !hasValidCsrfForCookieMutation(req)) {
        return sendErr(res, 403, 'Missing CSRF verification header.');
      }
      const raw = extractAuthToken(req).raw;
      const claims = verifyJwt(raw);
      if (claims?.jti) revokedJtis.add(claims.jti);
      const tokenId = claims?.jti || raw;
      if (tokenId) db.sessions = db.sessions.filter((s) => s.token !== tokenId);
      setSessionCookie(req, res, '', 0);
      persist();
      const workosLogoutUrl = claims?.workos_sid
        ? getWorkosLogoutUrl({ sessionId: claims.workos_sid, returnTo: `${requestOriginUrl(req)}/` })
        : null;
      return send(res, 200, { ok: true, workosLogoutUrl });
    }

    // ── me / profiles ─────────────────────────────────────────────────────
    if (pathname === '/api/me' && method === 'GET') {
      const ctx = authContext(req);
      const user = ctx?.user;
      if (!user) return send(res, 200, { user: null });
      const rbac = rbacForMedigigRole(user.role);
      return send(res, 200, {
        user: publicUser(user),
        freelancer: findFreelancer(user.id) || null,
        hirer: findHirer(user.id) || null,
        wallet: walletSummary(user.id),
        paymentMethods: db.paymentMethods[user.id] || [],
        unread: db.notifications.filter((n) => n.userId === user.id && !n.read).length,
        rbac: {
          role: rbac.rbacRole,
          permissions: rbac.permissions,
          landingPath: rbac.landingPath,
          dualAccess: rbac.dualAccess,
          verifiedVia: ctx?.claims ? 'jwt' : 'session',
        },
      });
    }

    if (pathname === '/api/profile' && method === 'PUT') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      if (b.name) user.name = String(b.name).trim();
      if (b.phone) user.phone = String(b.phone).trim();
      if (b.city) user.city = String(b.city).trim();
      if (b.role && ['freelancer', 'hirer', 'both'].includes(b.role) && user.role !== b.role) user.role = b.role;
      if (b.initials) user.initials = String(b.initials).slice(0, 3).toUpperCase();
      if (b.avatarUrl !== undefined) user.avatarUrl = b.avatarUrl ? String(b.avatarUrl).slice(0, 500) : null;
      persist();
      return send(res, 200, { user: publicUser(user) });
    }

    if (pathname === '/api/profile/freelancer' && method === 'PUT') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      let f = findFreelancer(user.id);
      if (!f) {
        f = {
          userId: user.id, profession: 'General Practitioner', specialty: 'General Practice', yearsExperience: 0,
          dailyRateCents: 150000, maxDistanceKm: 40, availableDates: [], skills: [], education: [], certifications: [],
          bio: '', rating: 0, reviewsCount: 0, completedGigs: 0, verified: false, city: user.city,
          lat: cityCoords(user.city)[0], lng: cityCoords(user.city)[1],
        };
        db.freelancers.push(f);
      }
      if (b.profession !== undefined) f.profession = String(b.profession).slice(0, 80);
      if (b.specialty !== undefined) f.specialty = String(b.specialty).slice(0, 80);
      if (b.yearsExperience !== undefined) f.yearsExperience = Math.max(0, Math.min(50, Number(b.yearsExperience) || 0));
      if (b.dailyRateCents !== undefined) f.dailyRateCents = Math.max(20000, Math.min(2000000, Math.round(Number(b.dailyRateCents) || 0)));
      if (b.maxDistanceKm !== undefined) f.maxDistanceKm = Math.max(1, Math.min(300, Number(b.maxDistanceKm) || 40));
      if (Array.isArray(b.skills)) f.skills = b.skills.map((s) => String(s).slice(0, 40)).slice(0, 12);
      if (Array.isArray(b.education)) f.education = b.education.slice(0, 8);
      if (Array.isArray(b.certifications)) f.certifications = b.certifications.slice(0, 12);
      if (Array.isArray(b.availableDates)) f.availableDates = [...new Set(b.availableDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
      if (b.bio !== undefined) f.bio = String(b.bio).slice(0, 1200);
      if (b.city) { f.city = String(b.city); f.lat = cityCoords(f.city)[0] + 0.008; f.lng = cityCoords(f.city)[1] + 0.008; }
      persist();
      return send(res, 200, { freelancer: f });
    }

    if (pathname === '/api/profile/hirer' && method === 'PUT') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      let h = findHirer(user.id);
      if (!h) {
        h = { userId: user.id, practiceName: `${user.name} Practice`, practiceType: 'Private Practice', registrationNumber: '', contactPerson: user.name, city: user.city, address: user.city, staffCount: 0 };
        db.hirers.push(h);
      }
      for (const key of ['practiceName', 'practiceType', 'registrationNumber', 'contactPerson', 'city', 'address']) {
        if (b[key] !== undefined) h[key] = String(b[key]).slice(0, 240);
      }
      if (b.staffCount !== undefined) h.staffCount = Math.max(0, Number(b.staffCount) || 0);
      persist();
      return send(res, 200, { hirer: h });
    }

    // ── discovery ─────────────────────────────────────────────────────────
    if (pathname === '/api/freelancers' && method === 'GET') {
      const viewer = authUser(req);
      const origin = visitorOrigin(viewer, url.searchParams);
      const profession = (url.searchParams.get('profession') || '').toLowerCase();
      const specialty = (url.searchParams.get('specialty') || '').toLowerCase();
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const maxRate = Number(url.searchParams.get('maxRate') || 0);
      const maxDistance = Number(url.searchParams.get('maxDistance') || 0);
      const date = url.searchParams.get('date') || '';
      const certified = url.searchParams.get('certified') === '1';
      const limit = Math.min(50, Number(url.searchParams.get('limit') || 24));

      let results = db.freelancers
        .map((f) => freelancerCard(f, origin, viewer?.id))
        .filter(Boolean)
        .filter((c) => !profession || c.profession.toLowerCase().includes(profession) || c.specialty.toLowerCase().includes(profession))
        .filter((c) => !specialty || c.specialty.toLowerCase().includes(specialty))
        .filter((c) => !maxRate || c.dailyRateCents <= maxRate * 100)
        .filter((c) => !maxDistance || c.distanceKm <= maxDistance)
        .filter((c) => !certified || c.verified)
        .filter((c) => !date || (db.freelancers.find((f) => f.userId === c.userId)?.availableDates || []).includes(date))
        .filter((c) => !q || `${c.name} ${c.profession} ${c.specialty} ${c.city} ${(c.skills || []).join(' ')}`.toLowerCase().includes(q));

      results.sort((a, b) => a.distanceKm - b.distanceKm || b.rating - a.rating);
      const professions = [...new Set(db.freelancers.map((f) => f.profession))].sort();
      return send(res, 200, { results: results.slice(0, limit), total: results.length, origin: origin.city, professions });
    }

    const proMatch = pathname.match(/^\/api\/freelancers\/([^/]+)$/);
    if (proMatch && method === 'GET') {
      const viewer = authUser(req);
      const origin = visitorOrigin(viewer, url.searchParams);
      const f = db.freelancers.find((x) => x.userId === proMatch[1]);
      if (!f) return sendErr(res, 404, 'Professional not found');
      const card = freelancerCard(f, origin, viewer?.id);
      return send(res, 200, { professional: card });
    }

    // ── bookings ──────────────────────────────────────────────────────────
    if (pathname === '/api/bookings' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const mine = db.bookings
        .filter((b) => b.hirerId === user.id || b.freelancerId === user.id)
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((b) => bookingView(b, user.id));
      return send(res, 200, { bookings: mine });
    }

    if (pathname === '/api/bookings' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      if (!['hirer', 'both'].includes(user.role) && !findHirer(user.id)) return sendErr(res, 403, 'Switch to hiring mode to book a professional.');
      const b = await readBody(req);
      const f = db.freelancers.find((x) => x.userId === b.freelancerId);
      const pro = findUser(b.freelancerId);
      if (!f || !pro) return sendErr(res, 404, 'Professional not found.');
      const dateStart = String(b.dateStart || '');
      const dateEnd = String(b.dateEnd || dateStart);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStart) || !/^\d{4}-\d{2}-\d{2}$/.test(dateEnd)) return sendErr(res, 400, 'Choose a valid start and end date.');
      if (dateStart < today()) return sendErr(res, 400, 'Start date cannot be in the past.');
      if (dateEnd < dateStart) return sendErr(res, 400, 'End date must be after the start date.');
      const days = Math.max(1, Math.round((new Date(dateEnd) - new Date(dateStart)) / 86400000) + 1);
      if (days > 30) return sendErr(res, 400, 'Bookings are limited to 30 days.');
      const missing = [];
      for (let i = 0; i < days; i++) {
        const d = addDays(dateStart, i);
        if (!(f.availableDates || []).includes(d)) missing.push(d);
      }
      if (missing.length) return sendErr(res, 409, `${pro.name} is not available on ${missing.slice(0, 3).join(', ')}.`, { unavailableDates: missing });
      const rate = f.dailyRateCents;
      const subtotal = rate * days;
      const fee = Math.round(subtotal * SERVICE_FEE_RATE);
      const total = subtotal + fee;
      if (user.walletCents < total) {
        return sendErr(res, 402, `You need R${((total - user.walletCents) / 100).toFixed(2)} more in your wallet. Top up to hold the escrow.`, { shortfallCents: total - user.walletCents, totalCents: total });
      }
      const hirer = findHirer(user.id);
      user.walletCents -= total;
      const booking = {
        id: id('bkg'), ref: `MG-${1000 + db.bookings.length + 1}`, hirerId: user.id, freelancerId: b.freelancerId,
        roleTitle: `${f.profession} · ${b.shiftType || f.specialty || 'Locum shift'}`,
        dateStart, dateEnd, timeSlot: String(b.timeSlot || '08:00–17:00'), days,
        rateCents: rate, serviceFeeCents: fee, totalCents: total, escrowCents: total,
        location: hirer?.address || `${user.city} · address shared on acceptance`, city: hirer?.city || user.city,
        distanceKm: haversineKm(cityCoords(hirer?.city || user.city), [f.lat, f.lng]),
        shiftType: String(b.shiftType || f.specialty || 'Locum'), notes: String(b.notes || '').slice(0, 800),
        status: 'pending_response', createdAt: nowIso(), atsStage: 'placed',
        preShiftPack: {
          title: `${hirer?.practiceName || user.city} Pre-Shift Orientation Pack`,
          pdfUrl: '/docs/netcare-preshift-pack.pdf',
          checklist: ['Access gate & biometric tag steps reviewed', 'Ward EMR & infection control protocol read', 'Emergency codes (2222) & POPIA consent confirmed'],
        },
        timeTracking: { breaks: [], breakMinutes: 0 },
        messages: [],
        expenses: [],
        timeline: [{ at: nowIso(), label: `Booking requested by ${user.name} · R${(total / 100).toFixed(2)} held in escrow`, by: 'hirer' }],
      };
      db.bookings.unshift(booking);
      tx(user.id, 'escrow_hold', -total, `Escrow · ${booking.ref} ${booking.roleTitle}`, { bookingId: booking.id, status: 'held', ref: booking.ref });
      notify(b.freelancerId, 'request', 'New job request', `${hirer?.practiceName || user.name} wants to hire you for ${booking.roleTitle} · ${dateStart}${dateEnd !== dateStart ? ` → ${dateEnd}` : ''} · ${booking.distanceKm} km away.`, { bookingId: booking.id, actions: ['accept', 'decline'] });
      notify(user.id, 'escrow', 'Funds held in escrow', `R${(total / 100).toFixed(2)} is held for ${pro.name} until the job is completed and confirmed.`, { bookingId: booking.id });
      persist();
      return send(res, 201, { booking: bookingView(booking, user.id), wallet: walletSummary(user.id) });
    }

    const bookingAction = pathname.match(/^\/api\/bookings\/([^/]+)\/([a-z-]+)$/);
    if (bookingAction && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const booking = db.bookings.find((b) => b.id === bookingAction[1] || b.ref === bookingAction[1]);
      if (!booking) return sendErr(res, 404, 'Booking not found.');
      const isHirer = booking.hirerId === user.id;
      const isPro = booking.freelancerId === user.id;
      if (!isHirer && !isPro) return sendErr(res, 403, 'You are not part of this booking.');
      const action = bookingAction[2];
      const body = await readBody(req).catch(() => ({}));
      const stamp = (label, by) => booking.timeline.push({ at: nowIso(), label, by });

      const refund = () => {
        if (booking.escrowCents > 0) {
          const hirer = findUser(booking.hirerId);
          if (hirer) hirer.walletCents += booking.escrowCents;
          tx(booking.hirerId, 'escrow_refund', booking.escrowCents, `Escrow returned · ${booking.ref}`, { bookingId: booking.id, ref: booking.ref });
          booking.escrowCents = 0;
        }
      };

      if (action === 'accept') {
        if (!isPro) return sendErr(res, 403, 'Only the professional can accept.');
        if (!['pending_response', 'requested'].includes(booking.status)) return sendErr(res, 409, 'This booking can no longer be accepted.');
        booking.status = 'accepted';
        booking.acceptedAt = nowIso();
        stamp('Accepted — full address released', 'freelancer');
        notify(booking.hirerId, 'accepted', 'Booking accepted', `${user.name} accepted ${booking.roleTitle} (${booking.ref}). Contact details and the full address are now visible.`, { bookingId: booking.id });
        notify(booking.freelancerId, 'address', 'Address unlocked', `${booking.location}`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'decline') {
        if (!isPro) return sendErr(res, 403, 'Only the professional can decline.');
        if (!['pending_response', 'requested'].includes(booking.status)) return sendErr(res, 409, 'This booking can no longer be declined.');
        booking.status = 'declined';
        refund();
        stamp('Declined by professional — escrow returned to hirer', 'freelancer');
        notify(booking.hirerId, 'declined', 'Booking declined', `${user.name} declined ${booking.roleTitle}. The escrow has been returned to your wallet.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'hirer-accept') {
        if (!isHirer) return sendErr(res, 403, 'Only the hirer can approve this request.');
        if (booking.status !== 'requested') return sendErr(res, 409, 'This request is no longer open.');
        if (user.walletCents < booking.totalCents) return sendErr(res, 402, 'Top up your wallet to fund escrow for this shift.', { shortfallCents: booking.totalCents - user.walletCents });
        user.walletCents -= booking.totalCents;
        booking.status = 'accepted';
        booking.escrowCents = booking.totalCents;
        booking.acceptedAt = nowIso();
        tx(user.id, 'escrow_hold', -booking.totalCents, `Escrow · ${booking.ref} ${booking.roleTitle}`, { bookingId: booking.id, status: 'held', ref: booking.ref });
        stamp(`Approved by hirer — R${(booking.totalCents / 100).toFixed(2)} held in escrow`, 'hirer');
        notify(booking.freelancerId, 'accepted', 'Shift approved', `Your request for ${booking.roleTitle} was approved. Full address: ${booking.location}`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id), wallet: walletSummary(user.id) });
      }

      if (action === 'hirer-decline') {
        if (!isHirer) return sendErr(res, 403, 'Only the hirer can decline this request.');
        if (booking.status !== 'requested') return sendErr(res, 409, 'This request is no longer open.');
        booking.status = 'declined';
        stamp('Declined by hirer', 'hirer');
        notify(booking.freelancerId, 'declined', 'Shift request declined', `Your request for ${booking.roleTitle} on ${booking.dateStart} was declined.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'start') {
        if (booking.status !== 'accepted') return sendErr(res, 409, 'Only accepted bookings can start.');
        booking.status = 'in_progress';
        stamp('Shift started', user.id === booking.freelancerId ? 'freelancer' : 'hirer');
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'complete') {
        if (!isPro) return sendErr(res, 403, 'Only the professional can mark a shift complete.');
        if (!['accepted', 'in_progress'].includes(booking.status)) return sendErr(res, 409, 'This booking cannot be completed.');
        booking.status = 'completed_by_pro';
        booking.completedAt = nowIso();
        stamp('Marked complete by professional', 'freelancer');
        notify(booking.hirerId, 'completion', 'Job completed — confirm to release', `${user.name} marked ${booking.roleTitle} complete. R${(booking.escrowCents / 100).toFixed(2)} is in escrow; confirm completion to start the release timer.`, { bookingId: booking.id, actions: ['confirm'] });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'confirm') {
        if (!isHirer) return sendErr(res, 403, 'Only the hirer can confirm completion.');
        if (!['completed_by_pro', 'in_progress', 'accepted'].includes(booking.status)) return sendErr(res, 409, 'This booking cannot be confirmed yet.');
        booking.status = 'pending_release';
        booking.completedAt = booking.completedAt || nowIso();
        booking.releaseAt = addBusinessDays(nowIso(), 5);
        stamp(`Completion confirmed — release scheduled for ${new Date(booking.releaseAt).toLocaleDateString('en-ZA')}`, 'hirer');
        notify(booking.freelancerId, 'escrow', 'Completion confirmed', `${findUser(booking.hirerId)?.name} confirmed ${booking.roleTitle}. R${(booking.rateCents * booking.days / 100).toFixed(2)} releases to your wallet on ${new Date(booking.releaseAt).toLocaleDateString('en-ZA')}.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'release') {
        if (booking.status !== 'pending_release') return sendErr(res, 409, 'Nothing to release yet.');
        const pro = findUser(booking.freelancerId);
        const amount = Math.round(booking.rateCents * booking.days);
        if (pro) pro.walletCents += amount;
        tx(booking.freelancerId, 'escrow_release', amount, `Escrow released · ${booking.ref} ${booking.roleTitle}`, { bookingId: booking.id, ref: booking.ref });
        booking.status = 'released';
        booking.releasedAt = nowIso();
        booking.escrowCents = 0;
        stamp(`R${(amount / 100).toFixed(2)} released to professional`, 'system');
        notify(booking.freelancerId, 'payout', 'Escrow released', `R${(amount / 100).toFixed(2)} landed in your MediGig wallet from ${booking.ref}.`, { bookingId: booking.id });
        notify(booking.hirerId, 'payout', 'Escrow released', `The escrow for ${booking.ref} was released to ${pro?.name}.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'cancel') {
        if (!['pending_response', 'requested', 'accepted'].includes(booking.status)) return sendErr(res, 409, 'This booking can no longer be cancelled.');
        booking.status = 'cancelled';
        refund();
        stamp('Booking cancelled — escrow returned', user.id === booking.hirerId ? 'hirer' : 'freelancer');
        notify(booking.hirerId === user.id ? booking.freelancerId : booking.hirerId, 'cancelled', 'Booking cancelled', `${booking.roleTitle} (${booking.ref}) was cancelled.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'rate') {
        if (!isHirer) return sendErr(res, 403, 'Only the hirer can rate this job.');
        if (!['completed_by_pro', 'pending_release', 'released'].includes(booking.status)) return sendErr(res, 409, 'Rate the job once it is complete.');
        const stars = Math.max(1, Math.min(5, Number(body.stars) || 5));
        booking.rating = stars;
        booking.review = String(body.review || '').slice(0, 600);
        booking.status = 'closed';
        const f = findFreelancer(booking.freelancerId);
        if (f) {
          f.rating = Math.round((((f.rating || 0) * (f.reviewsCount || 0) + stars) / ((f.reviewsCount || 0) + 1)) * 10) / 10;
          f.reviewsCount = (f.reviewsCount || 0) + 1;
          f.completedGigs = (f.completedGigs || 0) + 1;
        }
        stamp(`Rated ${stars}★ by hirer`, 'hirer');
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'dispute') {
        if (booking.status !== 'pending_release') return sendErr(res, 409, 'Disputes are open while escrow is pending release.');
        booking.status = 'disputed';
        stamp('Dispute opened — release paused', 'hirer');
        notify(booking.freelancerId, 'dispute', 'A dispute was opened', `The hirer opened a dispute on ${booking.ref}. MediGig support will review within 48 hours.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'ack-pack') {
        if (!isPro) return sendErr(res, 403, 'Only the assigned clinician signs the pre-shift pack.');
        booking.preShiftPack = {
          ...(booking.preShiftPack || {
            title: `${booking.city || 'Facility'} Pre-Shift Orientation Pack`,
            pdfUrl: '/docs/netcare-preshift-pack.pdf',
            checklist: ['Access gate & biometric tag steps reviewed', 'Ward EMR & infection control protocol read', 'Emergency codes (2222) & POPIA consent confirmed'],
          }),
          acknowledgedAt: nowIso(),
          signedBy: user.name,
        };
        stamp(`Pre-shift orientation pack read & signed by ${user.name}`, 'freelancer');
        notify(booking.hirerId, 'accepted', 'Pre-shift pack signed', `${user.name} read and signed the orientation pack for ${booking.ref}.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'check-in') {
        if (!isPro) return sendErr(res, 403, 'Only the assigned professional can GPS check in.');
        if (!['accepted', 'in_progress'].includes(booking.status)) return sendErr(res, 409, 'Accept the booking before clocking in.');
        const dest = cityCoords(booking.city);
        const lat = Number.isFinite(Number(body.lat)) ? Number(body.lat) : dest[0];
        const lng = Number.isFinite(Number(body.lng)) ? Number(body.lng) : dest[1];
        const gpsDist = haversineKm([lat, lng], dest);
        booking.timeTracking = {
          ...(booking.timeTracking || { breaks: [], breakMinutes: 0 }),
          checkInAt: nowIso(),
          checkInLat: Math.round(lat * 10000) / 10000,
          checkInLng: Math.round(lng * 10000) / 10000,
          gpsDistanceKm: gpsDist,
        };
        if (booking.status === 'accepted') booking.status = 'in_progress';
        stamp(`GPS clock-in verified (${gpsDist} km from ${booking.city} site)`, 'freelancer');
        notify(booking.hirerId, 'accepted', 'Clinician clocked in via GPS', `${user.name} checked in on site for ${booking.ref} (${gpsDist} km from facility coordinates).`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'break-toggle') {
        if (!isPro) return sendErr(res, 403, 'Only the assigned professional can log breaks.');
        const tt = booking.timeTracking || { breaks: [], breakMinutes: 0 };
        if (!tt.checkInAt || tt.checkOutAt) return sendErr(res, 409, 'Clock in first to log a break.');
        const breaks = Array.isArray(tt.breaks) ? [...tt.breaks] : [];
        const last = breaks[breaks.length - 1];
        if (last && !last.end) {
          last.end = nowIso();
          const mins = Math.max(1, Math.round((new Date(last.end) - new Date(last.start)) / 60000));
          tt.breakMinutes = (tt.breakMinutes || 0) + mins;
          stamp(`Break ended (${mins} min logged)`, 'freelancer');
        } else {
          breaks.push({ start: nowIso() });
          stamp('Shift break started', 'freelancer');
        }
        tt.breaks = breaks;
        booking.timeTracking = tt;
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'check-out') {
        if (!isPro) return sendErr(res, 403, 'Only the assigned professional can clock out.');
        const tt = booking.timeTracking || { breaks: [], breakMinutes: 0 };
        if (!tt.checkInAt) return sendErr(res, 409, 'Clock in before clocking out.');
        const endIso = nowIso();
        const breaks = Array.isArray(tt.breaks) ? [...tt.breaks] : [];
        const openBreak = breaks[breaks.length - 1];
        if (openBreak && !openBreak.end) {
          openBreak.end = endIso;
          tt.breakMinutes = (tt.breakMinutes || 0) + Math.max(1, Math.round((new Date(endIso) - new Date(openBreak.start)) / 60000));
        }
        tt.breaks = breaks;
        tt.checkOutAt = endIso;
        const elapsedMin = Math.max(1, Math.round((new Date(endIso) - new Date(tt.checkInAt)) / 60000));
        tt.totalMinutes = Math.max(1, elapsedMin - (tt.breakMinutes || 0));
        booking.timeTracking = tt;
        if (booking.status === 'in_progress') {
          booking.status = 'completed_by_pro';
          booking.completedAt = endIso;
        }
        stamp(`GPS clock-out · ${tt.totalMinutes} net min (${tt.breakMinutes || 0} min breaks) — marked complete`, 'freelancer');
        notify(booking.hirerId, 'completion', 'Shift clocked out — confirm timesheet', `${user.name} clocked out of ${booking.ref} (${tt.totalMinutes} net mins logged). Confirm to approve timesheet & release timer.`, { bookingId: booking.id, actions: ['confirm'] });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'fast-payout') {
        if (!isPro) return sendErr(res, 403, 'Only the professional can request an instant payout.');
        if (booking.status !== 'pending_release') return sendErr(res, 409, 'Fast payout is available once completion is confirmed.');
        const gross = Math.round(booking.rateCents * booking.days);
        const fastFee = Math.round(gross * 0.015);
        const net = Math.max(0, gross - fastFee);
        user.walletCents += net;
        tx(user.id, 'escrow_release', net, `Fast payout · ${booking.ref} (after R${(fastFee / 100).toFixed(2)} instant EFT fee)`, { bookingId: booking.id, ref: booking.ref });
        booking.status = 'released';
        booking.releasedAt = nowIso();
        booking.escrowCents = 0;
        booking.fastPayoutFeeCents = fastFee;
        stamp(`Fast payout settled immediately · R${(net / 100).toFixed(2)} credited (1.5% instant EFT fee)`, 'system');
        notify(user.id, 'payout', 'Fast payout settled', `R${(net / 100).toFixed(2)} landed immediately in your wallet from ${booking.ref}.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id), wallet: walletSummary(user.id) });
      }

      if (action === 'message') {
        const text = String(body.text || '').trim().slice(0, 600);
        if (!text) return sendErr(res, 400, 'Write a message first.');
        if (!Array.isArray(booking.messages)) booking.messages = [];
        booking.messages.push({
          id: id('msg'),
          senderId: user.id,
          senderName: user.name,
          text,
          masked: true,
          createdAt: nowIso(),
        });
        const recipient = isHirer ? booking.freelancerId : booking.hirerId;
        notify(recipient, 'accepted', `New message · ${booking.ref}`, `${user.name}: ${text.slice(0, 100)}`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'add-expense') {
        const amountCents = Math.round(Number(body.amountCents || 0));
        if (amountCents < 100 || amountCents > 2500000) return sendErr(res, 400, 'Enter an expense amount between R1 and R25,000.');
        if (!Array.isArray(booking.expenses)) booking.expenses = [];
        const exp = {
          id: id('exp'),
          category: String(body.category || 'Travel / Mileage').slice(0, 40),
          description: String(body.description || 'Locum shift travel & accommodation').slice(0, 160),
          km: body.km ? Number(body.km) : undefined,
          amountCents,
          status: 'pending',
          createdAt: nowIso(),
        };
        booking.expenses.push(exp);
        stamp(`Expense claim submitted: ${exp.category} (R${(amountCents / 100).toFixed(2)})`, 'freelancer');
        notify(booking.hirerId, 'request', `Travel / expense claim · ${booking.ref}`, `${user.name} submitted a R${(amountCents / 100).toFixed(2)} ${exp.category} claim.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'resolve-expense') {
        if (!isHirer) return sendErr(res, 403, 'Only the hirer can approve or decline expense claims.');
        const exp = (booking.expenses || []).find((e) => e.id === body.expenseId);
        if (!exp || exp.status !== 'pending') return sendErr(res, 404, 'Pending expense claim not found.');
        if (body.decision === 'approve') {
          if (user.walletCents < exp.amountCents) return sendErr(res, 402, 'Top up your wallet to reimburse this expense claim.');
          user.walletCents -= exp.amountCents;
          const pro = findUser(booking.freelancerId);
          if (pro) pro.walletCents += exp.amountCents;
          exp.status = 'approved';
          tx(user.id, 'escrow_hold', -exp.amountCents, `Expense reimbursement · ${booking.ref} (${exp.category})`, { bookingId: booking.id, ref: booking.ref });
          tx(booking.freelancerId, 'escrow_release', exp.amountCents, `Travel / expense reimbursed · ${booking.ref}`, { bookingId: booking.id, ref: booking.ref });
          stamp(`Expense approved & paid: R${(exp.amountCents / 100).toFixed(2)}`, 'hirer');
          notify(booking.freelancerId, 'payout', 'Expense claim reimbursed', `R${(exp.amountCents / 100).toFixed(2)} for ${exp.category} landed in your wallet.`, { bookingId: booking.id });
        } else {
          exp.status = 'declined';
          stamp(`Expense declined: ${exp.category}`, 'hirer');
        }
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id), wallet: walletSummary(user.id) });
      }

      if (action === 'request-swap') {
        if (!isPro) return sendErr(res, 403, 'Only the assigned clinician can request a shift swap.');
        const cand = body.candidateId ? findUser(body.candidateId) : null;
        booking.swapRequest = {
          requestedBy: user.name,
          candidateId: cand?.id || '',
          candidateName: cand?.name || 'Open qualified locum pool',
          reason: String(body.reason || 'Schedule conflict').slice(0, 200),
          status: 'pending',
          createdAt: nowIso(),
        };
        stamp(`Shift swap requested -> ${booking.swapRequest.candidateName}`, 'freelancer');
        notify(booking.hirerId, 'request', `Shift swap request · ${booking.ref}`, `${user.name} requested a swap to ${booking.swapRequest.candidateName}.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'resolve-swap') {
        if (!isHirer) return sendErr(res, 403, 'Only the practice can approve or decline a swap.');
        if (!booking.swapRequest || booking.swapRequest.status !== 'pending') return sendErr(res, 404, 'No pending swap request.');
        if (body.decision === 'approve') {
          booking.swapRequest.status = 'approved';
          if (booking.swapRequest.candidateId && findUser(booking.swapRequest.candidateId)) {
            const oldId = booking.freelancerId;
            booking.freelancerId = booking.swapRequest.candidateId;
            stamp(`Shift swap approved — reassigned to ${booking.swapRequest.candidateName}`, 'hirer');
            notify(oldId, 'accepted', `Swap approved · ${booking.ref}`, `You have been released from ${booking.ref}.`, { bookingId: booking.id });
            notify(booking.freelancerId, 'accepted', `Shift swapped to you · ${booking.ref}`, `${user.name} assigned ${booking.roleTitle} (${booking.dateStart}) to you.`, { bookingId: booking.id });
          } else {
            stamp('Shift swap approved for open pool', 'hirer');
          }
        } else {
          booking.swapRequest.status = 'declined';
          stamp('Shift swap declined — original assignment active', 'hirer');
        }
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'rate-hirer') {
        if (!isPro) return sendErr(res, 403, 'Only the clinician leaves facility feedback here.');
        const stars = Math.max(1, Math.min(5, Number(body.stars) || 5));
        booking.feedbackByPro = { stars, review: String(body.review || '').slice(0, 500), createdAt: nowIso() };
        stamp(`Facility rated ${stars}★ by clinician`, 'freelancer');
        notify(booking.hirerId, 'accepted', `Post-shift clinician feedback · ${booking.ref}`, `${user.name} rated this shift ${stars}★.`, { bookingId: booking.id });
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      if (action === 'ats-stage') {
        if (!isHirer) return sendErr(res, 403, 'Only the practice can update ATS stages.');
        if (!['screening', 'credentialed', 'placed'].includes(body.stage)) return sendErr(res, 400, 'Invalid ATS stage.');
        booking.atsStage = body.stage;
        stamp(`ATS onboarding stage updated to ${body.stage}`, 'hirer');
        persist();
        return send(res, 200, { booking: bookingView(booking, user.id) });
      }

      return sendErr(res, 400, 'Unknown booking action.');
    }

    // ── wallet ────────────────────────────────────────────────────────────
    if (pathname === '/api/wallet' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const txs = db.transactions.filter((t) => t.userId === user.id).slice(0, 100);
      const earningsByMonth = {};
      for (const t of txs) {
        if (t.type !== 'escrow_release') continue;
        const key = t.createdAt.slice(0, 7);
        earningsByMonth[key] = (earningsByMonth[key] || 0) + t.amountCents;
      }
      return send(res, 200, {
        wallet: walletSummary(user.id),
        transactions: txs,
        paymentMethods: db.paymentMethods[user.id] || [],
        earningsByMonth,
        feeRate: SERVICE_FEE_RATE,
      });
    }

    if (pathname === '/api/wallet/topup' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const amountCents = Math.round(Number(b.amountCents || 0));
      if (amountCents < 10000) return sendErr(res, 400, 'Minimum top-up is R100.');
      if (amountCents > 5000000) return sendErr(res, 400, 'Maximum top-up is R50,000.');
      const method = ['payfast', 'paystack', 'card', 'eft'].includes(b.method) ? b.method : 'payfast';
      user.walletCents += amountCents;
      const ref = `${method.toUpperCase()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      tx(user.id, 'topup', amountCents, `Wallet top-up · ${method === 'payfast' ? 'PayFast' : method === 'paystack' ? 'Paystack' : method === 'eft' ? 'Instant EFT' : 'Card'}`, { ref });
      notify(user.id, 'wallet', 'Wallet topped up', `R${(amountCents / 100).toFixed(2)} added via ${method}. Reference ${ref}.`, {});
      persist();
      return send(res, 200, { wallet: walletSummary(user.id), reference: ref });
    }

    if (pathname === '/api/wallet/withdraw' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const amountCents = Math.round(Number(b.amountCents || 0));
      if (amountCents < 10000) return sendErr(res, 400, 'Minimum withdrawal is R100.');
      if (amountCents > user.walletCents) return sendErr(res, 402, 'Withdrawal is more than your available balance.');
      user.walletCents -= amountCents;
      const bank = String(b.bank || 'FNB •••• 7781');
      tx(user.id, 'withdrawal', -amountCents, `Withdrawal to ${bank}`, { status: 'processing' });
      notify(user.id, 'payout', 'Withdrawal requested', `R${(amountCents / 100).toFixed(2)} is on its way to ${bank}. 1–2 business days.`, {});
      persist();
      return send(res, 200, { wallet: walletSummary(user.id), bank });
    }

    if (pathname === '/api/wallet/payment-methods' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const list = db.paymentMethods[user.id] || [];
      list.push({ id: id('pm'), type: b.type === 'bank' ? 'bank' : 'card', label: String(b.label || 'New method'), primary: list.length === 0 });
      db.paymentMethods[user.id] = list;
      persist();
      return send(res, 200, { paymentMethods: list });
    }

    // ── notifications ─────────────────────────────────────────────────────
    if (pathname === '/api/notifications' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const list = db.notifications.filter((n) => n.userId === user.id).slice(0, 50);
      return send(res, 200, { notifications: list, unread: list.filter((n) => !n.read).length });
    }

    if (pathname === '/api/notifications/read' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      for (const n of db.notifications) {
        if (n.userId !== user.id) continue;
        if (b.all || (Array.isArray(b.ids) && b.ids.includes(n.id))) n.read = true;
      }
      persist();
      return send(res, 200, { ok: true });
    }

    // ── uploads (base64 JSON, no multipart dependency) ────────────────────
    if (pathname === '/api/uploads' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req, 8 * 1024 * 1024);
      const mime = String(b.mime || 'application/pdf');
      const allowed = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp' };
      if (!allowed[mime]) return sendErr(res, 400, 'Only PDF, PNG, JPG or WEBP files are accepted.');
      const b64 = String(b.data || '').replace(/^data:[^,]+,/, '');
      const buf = Buffer.from(b64, 'base64');
      if (!buf.length || buf.length > 6 * 1024 * 1024) return sendErr(res, 400, 'File must be smaller than 6 MB.');
      const prefix = b.kind === 'avatar' ? 'avatar' : 'cert';
      const name = `${prefix}_${user.id}_${Date.now()}${allowed[mime]}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
      persist();
      return send(res, 200, { url: `/uploads/${name}`, name: String(b.name || name).slice(0, 160), size: buf.length });
    }

    // ── posts (open shifts) ───────────────────────────────────────────────
    if (pathname === '/api/posts' && method === 'GET') {
      const viewer = authUser(req);
      const list = db.posts.map((p) => {
        const h = findHirer(p.hirerId);
        return { ...p, practiceName: h?.practiceName, practiceType: h?.practiceType, city: p.city || h?.city };
      });
      return send(res, 200, { posts: list.filter((p) => p.status === 'open'), viewer: viewer?.id || null });
    }

    if (pathname === '/api/posts' && method === 'POST') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const b = await readBody(req);
      const post = {
        id: id('pst'), hirerId: user.id, title: String(b.title || 'Locum shift').slice(0, 120),
        profession: String(b.profession || 'Any').slice(0, 60), specialty: String(b.specialty || '').slice(0, 60),
        city: String(b.city || user.city), dateStart: String(b.dateStart || today()), dateEnd: String(b.dateEnd || b.dateStart || today()),
        timeSlot: String(b.timeSlot || '08:00–17:00'), rateCents: Math.max(20000, Math.round(Number(b.rateCents) || 150000)),
        notes: String(b.notes || '').slice(0, 800), autoSchedule: Boolean(b.autoSchedule), status: 'open', createdAt: nowIso(),
      };
      db.posts.unshift(post);
      persist();
      return send(res, 201, { post });
    }

    const postRequest = pathname.match(/^\/api\/posts\/([^/]+)\/request$/);
    if (postRequest && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const f = findFreelancer(user.id);
      if (!f) return sendErr(res, 403, 'Add a professional profile before requesting shifts.');
      const post = db.posts.find((p) => p.id === postRequest[1]);
      if (!post || post.status !== 'open') return sendErr(res, 404, 'This shift is no longer open.');
      if (db.bookings.some((b) => b.postId === post.id && b.freelancerId === user.id && !['declined', 'cancelled'].includes(b.status))) {
        return sendErr(res, 409, 'You have already requested this shift.');
      }
      const hirer = findHirer(post.hirerId);
      const hirerUser = findUser(post.hirerId);
      const days = Math.max(1, Math.round((new Date(post.dateEnd) - new Date(post.dateStart)) / 86400000) + 1);
      const subtotal = post.rateCents * days;
      const fee = Math.round(subtotal * SERVICE_FEE_RATE);
      const total = subtotal + fee;
      const canAuto = Boolean(post.autoSchedule && f.verified && hirerUser && hirerUser.walletCents >= total);
      let escrowCents = 0;
      let status = 'requested';
      const timeline = [{ at: nowIso(), label: `${user.name} requested this shift`, by: 'freelancer' }];
      if (canAuto) {
        hirerUser.walletCents -= total;
        escrowCents = total;
        status = 'accepted';
        tx(hirerUser.id, 'escrow_hold', -total, `Auto-schedule escrow · MG-${1000 + db.bookings.length + 1}`, { status: 'held' });
        timeline.push({ at: nowIso(), label: `Auto-scheduled verified clinician · R${(total / 100).toFixed(2)} held in escrow`, by: 'system' });
      }
      const booking = {
        id: id('bkg'), ref: `MG-${1000 + db.bookings.length + 1}`, postId: post.id,
        hirerId: post.hirerId, freelancerId: user.id, roleTitle: `${f.profession} · ${post.specialty || post.title}`,
        dateStart: post.dateStart, dateEnd: post.dateEnd, timeSlot: post.timeSlot, days,
        rateCents: post.rateCents, serviceFeeCents: fee, totalCents: total, escrowCents,
        location: hirer?.address || post.city, city: post.city,
        distanceKm: haversineKm(cityCoords(post.city), [f.lat, f.lng]),
        shiftType: post.specialty || 'Locum', notes: post.notes || '', status, createdAt: nowIso(),
        acceptedAt: canAuto ? nowIso() : undefined,
        atsStage: canAuto ? 'placed' : 'screening',
        preShiftPack: {
          title: `${hirer?.practiceName || post.city} Pre-Shift Orientation Pack`,
          pdfUrl: '/docs/netcare-preshift-pack.pdf',
          checklist: ['Access gate & biometric tag steps reviewed', 'Ward EMR & infection control protocol read', 'Emergency codes (2222) & POPIA consent confirmed'],
        },
        timeTracking: { breaks: [], breakMinutes: 0 },
        messages: [],
        expenses: [],
        timeline,
      };
      db.bookings.unshift(booking);
      if (canAuto) {
        notify(post.hirerId, 'accepted', 'Auto-scheduled verified shift', `${user.name} was automatically scheduled into ${post.title} with R${(total / 100).toFixed(2)} held in escrow.`, { bookingId: booking.id });
        notify(user.id, 'accepted', 'Auto-scheduled — shift confirmed!', `Your verified profile matched ${post.title}. Full address unlocked: ${booking.location}`, { bookingId: booking.id });
      } else {
        notify(post.hirerId, 'request', 'New shift request', `${user.name} (${f.profession}) requested ${post.title} · ${post.dateStart}.`, { bookingId: booking.id, actions: ['hirer-accept', 'hirer-decline'] });
        notify(user.id, 'request', 'Request sent', `Your request for ${post.title} was sent to ${hirer?.practiceName || 'the practice'}. You'll be notified once approved.`, { bookingId: booking.id });
      }
      persist();
      return send(res, 201, { booking: bookingView(booking, user.id) });
    }

    // ── AI copilot ────────────────────────────────────────────────────────
    if (pathname === '/api/ai/status' && method === 'GET') {
      return send(res, 200, {
        configured: PROVIDER_ORDER.some((p) => PROVIDERS[p]?.key),
        provider: AI_PROVIDER, model: AI_MODEL, lastOk: aiLastOk,
        features: ['matching', 'shift-brief', 'escrow-help', 'earnings-summary'],
      });
    }

    if (pathname === '/api/ai/copilot' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const message = String(b.message || '').slice(0, 1200).trim();
      if (!message) return sendErr(res, 400, 'Tell the copilot what you need.');
      const intent = detectIntent(message);
      const matches = intent === 'find' ? matchFreelancers(message, user) : [];
      const wallet = walletSummary(user.id);
      const bookings = bookingSummary(user);
      const role = findHirer(user.id) ? (findFreelancer(user.id) ? 'both' : 'hirer') : 'freelancer';
      const context = {
        user: { name: user.name, role, city: user.city },
        wallet: { available: wallet.balanceCents / 100, escrowPending: wallet.escrowPendingCents / 100 },
        bookings: bookings.upcoming,
        matches: matches.map((m) => ({ name: m.name, profession: m.profession, specialty: m.specialty, ratePerDay: m.dailyRateCents / 100, km: m.distanceKm, verified: m.verified, availableToday: m.availableToday })),
      };
      const started = Date.now();
      const llm = await callLLM([
        { role: 'system', content: COPILOT_SYSTEM },
        { role: 'user', content: `CONTEXT:\n${JSON.stringify(context)}\n\nUSER MESSAGE:\n${message}` },
      ], 420);
      const reply = llm?.text || aiFallback(intent, message, matches, user);
      const suggestions = role === 'hirer' || role === 'both'
        ? ['Find an ICU nurse near me', 'Draft a shift brief for a Saturday clinic', 'How does escrow protect me?']
        : ['Find cardiology shifts in Johannesburg', 'When do I get paid?', 'Summarise my earnings'];
      persist();
      return send(res, 200, {
        reply,
        intent,
        matches: matches.map((m) => ({
          userId: m.userId, name: m.name, initials: m.initials, avatarUrl: m.avatarUrl, profession: m.profession, specialty: m.specialty,
          dailyRateCents: m.dailyRateCents, distanceKm: m.distanceKm, verified: m.verified, rating: m.rating, reviewsCount: m.reviewsCount, city: m.city,
        })),
        suggestions,
        provider: llm?.provider || 'medigig-rules',
        model: llm?.model || 'fallback',
        latencyMs: Date.now() - started,
      });
    }

    if (pathname === '/api/ai/brief' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const brief = {
        title: String(b.title || 'Locum shift'),
        profession: String(b.profession || 'Medical professional'),
        dateStart: String(b.dateStart || today()),
        dateEnd: String(b.dateEnd || b.dateStart || today()),
        timeSlot: String(b.timeSlot || '08:00–17:00'),
        city: String(b.city || user.city),
        rateCents: Math.round(Number(b.rateCents) || 150000),
        notes: String(b.notes || ''),
      };
      const fallback = `We need a ${brief.profession} for ${brief.title} in ${brief.city} on ${brief.dateStart}${brief.dateEnd !== brief.dateStart ? ` to ${brief.dateEnd}` : ''} (${brief.timeSlot}). Day rate R${(brief.rateCents / 100).toLocaleString('en-ZA')}. ${brief.notes || 'Must be HPCSA/SANC registered with current certification.'} Escrow-protected booking via MediGig ZA.`;
      const llm = await callLLM([
        { role: 'system', content: 'You write short, clear shift briefs for a South African medical staffing marketplace. 3-5 sentences, no markdown, include dates, times, rate in ZAR, registration requirement, and that payment is escrow-protected.' },
        { role: 'user', content: JSON.stringify(brief) },
      ], 260);
      return send(res, 200, { brief: llm?.text || fallback, provider: llm?.provider || 'medigig-rules', model: llm?.model || 'fallback' });
    }

    // ── stats (landing + dashboards) ──────────────────────────────────────
    if (pathname === '/api/stats' && method === 'GET') {
      const released = db.transactions.filter((t) => t.type === 'escrow_release');
      return send(res, 200, {
        professionals: db.freelancers.length,
        practices: db.hirers.length,
        gigs: db.bookings.filter((b) => b.status === 'closed').length + 128,
        paidOutCents: released.reduce((s, t) => s + t.amountCents, 0) + 4820000,
        avgFillHours: 6,
        cities: [...new Set(db.freelancers.map((f) => f.city))].length,
      });
    }

    if (pathname === '/api/database' && method === 'GET') {
      const { testSupabaseConnection } = await import('./supabase.js');
      const conn = await testSupabaseConnection();
      return send(res, 200, {
        provider: 'supabase',
        project: 'MediGig Database',
        ref: process.env.SUPABASE_PROJECT_REF || 'kppytyiudsmrufsfndfs',
        connected: conn.ok,
        details: conn,
        tables: {
          users: db.users.length,
          freelancers: db.freelancers.length,
          hirers: db.hirers.length,
          bookings: db.bookings.length,
          posts: db.posts.length,
          transactions: db.transactions.length,
          notifications: db.notifications.length,
          announcements: db.announcements.length,
          campaigns: db.campaigns.length,
          demoLeads: db.demoLeads.length,
          integrations: db.integrations ? 1 : 0,
        },
      });
    }

    // ── operations hub (announcements, campaigns, expiry alerts, ATS, integrations, demo leads) ──
    if (pathname === '/api/hub' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const nowMs = Date.now();
      const expiryAlerts = [];
      for (const f of db.freelancers) {
        const u = findUser(f.userId);
        if (user.role === 'freelancer' && f.userId !== user.id) continue;
        for (const c of f.certifications || []) {
          if (!c.expiresAt) continue;
          const daysLeft = Math.ceil((new Date(`${c.expiresAt}T12:00:00`).getTime() - nowMs) / 86400000);
          if (daysLeft <= 60) {
            expiryAlerts.push({
              userId: f.userId,
              name: u?.name || 'Clinician',
              certName: c.name,
              category: c.category || 'License',
              expiresAt: c.expiresAt,
              daysLeft,
            });
          }
        }
      }
      expiryAlerts.sort((a, b) => a.daysLeft - b.daysLeft);
      const swapCandidates = db.freelancers.map((f) => {
        const u = findUser(f.userId);
        return { userId: f.userId, name: u?.name || '', profession: f.profession, city: f.city };
      });
      return send(res, 200, {
        announcements: db.announcements,
        campaigns: db.campaigns,
        integrations: db.integrations,
        expiryAlerts,
        swapCandidates,
        demoLeadsCount: db.demoLeads.length,
      });
    }

    if (pathname === '/api/hub/announcements' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const b = await readBody(req);
      const item = {
        id: id('ann'),
        title: String(b.title || '').trim().slice(0, 140),
        body: String(b.body || '').trim().slice(0, 600),
        category: ['Announcement', 'Recognition', 'Policy'].includes(b.category) ? b.category : 'Announcement',
        kudosTo: b.kudosTo ? String(b.kudosTo).slice(0, 80) : undefined,
        pdfUrl: b.pdfUrl ? String(b.pdfUrl).slice(0, 200) : undefined,
        author: user.name,
        createdAt: nowIso(),
      };
      if (!item.title || !item.body) return sendErr(res, 400, 'Add both a title and message.');
      db.announcements.unshift(item);
      persist();
      return send(res, 201, { announcement: item });
    }

    if (pathname === '/api/hub/campaigns' && method === 'POST') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const b = await readBody(req);
      const subject = String(b.subject || '').trim().slice(0, 140);
      const message = String(b.message || '').trim().slice(0, 500);
      if (!subject || !message) return sendErr(res, 400, 'Subject and message are required.');
      const targetCity = String(b.targetCity || 'All cities');
      const targetProfession = String(b.targetProfession || 'All professions');
      const channel = ['Email & SMS', 'SMS', 'In-App Push'].includes(b.channel) ? b.channel : 'Email & SMS';
      const recipients = db.freelancers.filter((f) =>
        (targetCity === 'All cities' || f.city.toLowerCase() === targetCity.toLowerCase()) &&
        (targetProfession === 'All professions' || f.profession.toLowerCase() === targetProfession.toLowerCase())
      );
      for (const r of recipients) {
        notify(r.userId, 'request', `${channel}: ${subject}`, message, {});
      }
      const campaign = {
        id: id('cmp'),
        hirerId: user.id,
        channel,
        targetCity,
        targetProfession,
        subject,
        message,
        recipientCount: recipients.length,
        sentAt: nowIso(),
      };
      db.campaigns.unshift(campaign);
      persist();
      return send(res, 201, { campaign });
    }

    if (pathname === '/api/hub/invite' && method === 'POST') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const b = await readBody(req);
      const pro = findUser(b.freelancerId);
      const hirer = findHirer(user.id);
      if (!pro) return sendErr(res, 404, 'Professional not found.');
      const title = String(b.title || 'Locum shift invitation').slice(0, 120);
      notify(pro.id, 'request', `Job invitation from ${hirer?.practiceName || user.name}`, `${hirer?.practiceName || user.name} personally invited you to apply for "${title}" in ${b.city || user.city}. Open Discover -> Open shifts to accept.`, {});
      persist();
      return send(res, 200, { ok: true, invited: pro.name });
    }

    if (pathname === '/api/hub/expiry-scan' && method === 'POST') {
      const user = requireAuth(req, res);
      if (!user) return;
      const fl = findFreelancer(user.id);
      let count = 0;
      const targets = fl ? [fl] : db.freelancers;
      const nowMs = Date.now();
      for (const f of targets) {
        for (const c of f.certifications || []) {
          if (!c.expiresAt) continue;
          const daysLeft = Math.ceil((new Date(`${c.expiresAt}T12:00:00`).getTime() - nowMs) / 86400000);
          if (daysLeft <= 60) {
            notify(f.userId, 'completion', `Credential expiry alert: ${c.name}`, `${c.name} expires in ${Math.max(0, daysLeft)} day(s) (${c.expiresAt}). Upload a renewed PDF in Profile -> Verification.`, {});
            count += 1;
          }
        }
      }
      persist();
      return send(res, 200, { alerted: count });
    }

    if (pathname === '/api/hub/integrations' && method === 'PUT') {
      const user = requireAdmin(req, res);
      if (!user) return;
      const b = await readBody(req);
      db.integrations = {
        ...db.integrations,
        whiteLabelName: b.whiteLabelName ? String(b.whiteLabelName).slice(0, 80) : db.integrations.whiteLabelName,
        appTagline: b.appTagline ? String(b.appTagline).slice(0, 140) : db.integrations.appTagline,
        payrollPartner: b.payrollPartner ? String(b.payrollPartner).slice(0, 60) : db.integrations.payrollPartner,
        webhooks: Array.isArray(b.webhooks) ? b.webhooks.slice(0, 8) : db.integrations.webhooks,
      };
      persist();
      return send(res, 200, { integrations: db.integrations });
    }

    if (pathname === '/api/workos/status' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const status = await workosStatus();
      return send(res, 200, {
        ...status,
        callbackUrl: `${requestOriginUrl(req)}/api/auth/callback`,
      });
    }

    if (pathname === '/api/workos/roles' && method === 'GET') {
      const user = requireAuth(req, res);
      if (!user) return;
      const origin = requestOriginUrl(req);
      const roles = await listWorkosRoles();
      return send(res, 200, {
        roles,
        currentRbac: rbacForMedigigRole(user.role),
        authkitEnabled: Boolean(process.env.WORKOS_CLIENT_ID),
        callbackUrl: `${origin}/api/auth/callback`,
        initiateLoginUrl: `${origin}/api/auth/workos/authorize`,
        signOutUrl: `${origin}/`,
        ...getAuthKitUrls(),
      });
    }

    if (pathname === '/api/admin/overview' && method === 'GET') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const roles = await listWorkosRoles();
      return send(res, 200, {
        authorized: true,
        rbacRole: 'admin',
        managedUsers: db.users.map((u) => {
          const r = rbacForMedigigRole(u.role);
          return {
            id: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            rbacRole: r.rbacRole,
            landingPath: r.landingPath,
            city: u.city,
            workosUserId: u.workosUserId || null,
          };
        }),
        workosRoles: roles,
        metrics: {
          totalUsers: db.users.length,
          admins: db.users.filter((u) => ['hirer', 'both'].includes(u.role)).length,
          customers: db.users.filter((u) => u.role === 'freelancer').length,
          openShifts: db.posts.filter((p) => p.status === 'open').length,
          pendingApplicants: db.bookings.filter((b) => b.hirerId === admin.id && b.status === 'requested').length,
        },
      });
    }

    if (pathname === '/api/admin/assign-role' && method === 'POST') {
      const admin = requireAdmin(req, res);
      if (!admin) return;
      const b = await readBody(req);
      const target = findUser(String(b.userId || ''));
      if (!target) return sendErr(res, 404, 'User not found.');
      const nextRbac = b.rbacRole === 'admin' ? 'admin' : b.rbacRole === 'customer' ? 'customer' : null;
      if (!nextRbac) return sendErr(res, 400, 'Specify a valid RBAC role (admin or customer).');
      target.role = nextRbac === 'admin' ? (target.role === 'both' ? 'both' : 'hirer') : 'freelancer';
      if (target.role === 'hirer' && !findHirer(target.id)) {
        db.hirers.push({
          userId: target.id, practiceName: `${target.name} Practice`, practiceType: 'Private Practice',
          registrationNumber: '', contactPerson: target.name, city: target.city, address: target.city, staffCount: 1,
        });
      }
      if (target.role === 'freelancer' && !findFreelancer(target.id)) {
        db.freelancers.push({
          userId: target.id, profession: 'General Practitioner', specialty: 'General Practice',
          yearsExperience: 2, dailyRateCents: 150000, maxDistanceKm: 40, availableDates: [],
          skills: [], education: [], certifications: [], bio: '', rating: 5.0, reviewsCount: 0,
          completedGigs: 0, verified: Boolean(target.verified), city: target.city,
          lat: cityCoords(target.city)[0] + 0.01, lng: cityCoords(target.city)[1] + 0.01,
        });
      }
      const wosSync = target.workosUserId
        ? await updateWorkosUserRbacRole({ workosUserId: target.workosUserId, medigigRole: target.role }).catch(() => ({ ok: false }))
        : { ok: false, skipped: true };
      if (IS_VERCEL) await flushPersist();
      else persist();
      return send(res, 200, {
        user: publicUser(target),
        rbac: rbacForMedigigRole(target.role),
        workos: wosSync,
      });
    }

    if (pathname === '/api/hub/provision-user' && method === 'POST') {
      const actor = requireAdmin(req, res);
      if (!actor) return;
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const email = String(b.email || '').trim().toLowerCase();
      const password = String(b.password || '');
      const role = ['freelancer', 'hirer', 'both'].includes(b.role) ? b.role : 'hirer';
      const city = String(b.city || actor.city || 'Johannesburg').trim();
      if (!name || name.length < 2) return sendErr(res, 400, 'Please enter the user’s full name.');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return sendErr(res, 400, 'Please enter a valid email address.');
      if (password.length < 8) return sendErr(res, 400, 'Temporary password must be at least 8 characters.');
      if (db.users.some((u) => u.email === email)) return sendErr(res, 409, 'An account with this email already exists.');

      const actorHirer = findHirer(actor.id);
      const practiceName = String(b.practiceName || actorHirer?.practiceName || `${name} Practice`).slice(0, 120);
      const practiceType = String(b.practiceType || actorHirer?.practiceType || 'Private Hospital').slice(0, 60);

      const newUser = {
        id: id('usr'),
        name,
        email,
        phone: String(b.phone || '').trim(),
        role,
        city,
        passwordHash: hashPassword(password),
        walletCents: 0,
        initials: initialsOf(name),
        verified: true,
        createdAt: nowIso(),
      };
      db.users.push(newUser);

      if (role === 'freelancer' || role === 'both') {
        db.freelancers.push({
          userId: newUser.id,
          profession: String(b.profession || 'Registered Nurse').slice(0, 80),
          specialty: String(b.specialty || 'General Ward').slice(0, 80),
          yearsExperience: Math.max(0, Math.min(50, Number(b.yearsExperience) || 3)),
          dailyRateCents: Math.max(20000, Math.min(2000000, Math.round(Number(b.dailyRateCents) || 120000))),
          maxDistanceKm: 45,
          availableDates: [],
          skills: [],
          education: [],
          certifications: [],
          bio: '',
          rating: 5.0,
          reviewsCount: 0,
          completedGigs: 0,
          verified: true,
          city,
          lat: cityCoords(city)[0] + 0.01,
          lng: cityCoords(city)[1] + 0.01,
        });
      }

      if (role === 'hirer' || role === 'both') {
        db.hirers.push({
          userId: newUser.id,
          practiceName,
          practiceType,
          registrationNumber: String(actorHirer?.registrationNumber || '').slice(0, 60),
          contactPerson: name,
          city,
          address: actorHirer?.address || city,
          staffCount: actorHirer?.staffCount || 1,
        });
      }

      const workosRes = await provisionWorkosAccount({
        name,
        email,
        password,
        role,
        city,
        practiceName,
        practiceType,
        medigigUserId: newUser.id,
      }).catch(() => null);

      if (workosRes?.ok && workosRes.workosUserId) {
        newUser.workosUserId = workosRes.workosUserId;
        const h = findHirer(newUser.id);
        if (h && workosRes.workosOrgId) h.workosOrgId = workosRes.workosOrgId;
      }

      notify(actor.id, 'accepted', 'Account created via WorkOS', `${name} (${role}) has been provisioned in WorkOS and added to MediGig.`, {});
      if (IS_VERCEL) await flushPersist();
      else persist();
      return send(res, 201, {
        user: publicUser(newUser),
        workos: {
          provisioned: Boolean(workosRes?.ok),
          userId: workosRes?.workosUserId || null,
          orgId: workosRes?.workosOrgId || null,
          error: workosRes?.error,
        },
      });
    }

    if (pathname === '/api/demo-leads' && method === 'POST') {
      const b = await readBody(req);
      const name = String(b.name || '').trim();
      const email = String(b.email || '').trim();
      const organization = String(b.organization || '').trim();
      if (!name || !email) return sendErr(res, 400, 'Please enter your name and work email.');
      const lead = {
        id: id('lead'),
        name: name.slice(0, 100),
        email: email.slice(0, 120),
        organization: organization.slice(0, 120),
        staffSize: String(b.staffSize || '10–50 beds / clinicians').slice(0, 60),
        createdAt: nowIso(),
      };
      db.demoLeads.unshift(lead);
      persist();
      return send(res, 201, { ok: true, lead });
    }

    // ── production static ─────────────────────────────────────────────────
    if (!pathname.startsWith('/api')) {
      if (IS_PROD && fs.existsSync(DIST)) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        let file = path.join(DIST, rel);
        if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
        const ext = path.extname(file).toLowerCase();
        const mime = {
          '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8', '.pdf': 'application/pdf',
          '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
          '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
        }[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable' });
        return fs.createReadStream(file).pipe(res);
      }
      if (!IS_PROD) return sendErr(res, 404, 'Dev UI is served by Vite on :5173');
    }

    return sendErr(res, 404, 'Not found');
  } catch (err) {
    console.error('[api]', err);
    return sendErr(res, err?.status || 500, err?.message || 'Something went wrong.');
  }
});

if (process.env.AUTO_LISTEN === 'true') {
  server.listen(PORT, () => {
    console.log(`MediGig ZA API on http://localhost:${PORT} · ${IS_PROD ? 'production (static + api)' : 'development api'} · db ${DB_FILE}`);
    console.log(`AI provider: ${AI_PROVIDER}/${AI_MODEL} · configured=${PROVIDER_ORDER.some((p) => PROVIDERS[p]?.key)}`);
  });
}

export default server;

