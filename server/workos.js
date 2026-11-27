import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

(function loadEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    if (process.env[key]) continue;
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    process.env[key] = val;
  }
})();

const WORKOS_BASE = 'https://api.workos.com';

function apiKey() {
  return process.env.WORKOS_API_KEY || '';
}

function clientId() {
  return process.env.WORKOS_CLIENT_ID || '';
}

export function rbacForMedigigRole(medigigRole = 'freelancer') {
  const normalized = String(medigigRole || 'freelancer').toLowerCase();
  if (normalized === 'hirer') {
    return {
      role: 'admin',
      rbacRole: 'admin',
      workosRoleSlug: 'admin',
      landingPath: '/admin-dashboard',
      dualAccess: false,
      permissions: ['shifts:post', 'applicants:review', 'escrow:release', 'users:provision', 'hub:manage', 'analytics:read'],
    };
  }
  if (normalized === 'both') {
    return {
      role: 'admin',
      rbacRole: 'admin',
      workosRoleSlug: 'admin',
      landingPath: '/admin-dashboard',
      dualAccess: true,
      permissions: ['shifts:post', 'applicants:review', 'escrow:release', 'users:provision', 'hub:manage', 'analytics:read', 'shifts:browse', 'shifts:apply'],
    };
  }
  return {
    role: 'customer',
    rbacRole: 'customer',
    workosRoleSlug: 'customer',
    landingPath: '/customer-dashboard',
    dualAccess: false,
    permissions: ['shifts:browse', 'shifts:apply', 'schedule:manage', 'wallet:view', 'documents:manage'],
  };
}

export function medigigRoleFromWorkosRole(workosRoleSlug = 'customer', fallback = 'freelancer') {
  const s = String(workosRoleSlug || '').toLowerCase();
  if (s === 'admin' || s === 'owner') return 'hirer';
  if (s === 'customer' || s === 'member') return 'freelancer';
  return fallback;
}

async function workosFetch(endpoint, options = {}) {
  const key = apiKey();
  if (!key) return { ok: false, status: 0, error: 'WORKOS_API_KEY not configured' };
  try {
    const res = await fetch(`${WORKOS_BASE}${endpoint}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || 'WorkOS request failed' };
  }
}

export async function listWorkosRoles() {
  if (!apiKey()) return [];
  const res = await workosFetch('/authorization/roles');
  if (!res.ok || !Array.isArray(res.data?.data)) return [];
  const order = { admin: 0, customer: 1, member: 2 };
  return res.data.data
    .map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description,
      permissions: Array.isArray(r.permissions) ? r.permissions : [],
    }))
    .sort((a, b) => (order[a.slug] ?? 9) - (order[b.slug] ?? 9));
}

export async function workosStatus() {
  if (!apiKey()) {
    return {
      configured: false,
      authkitEnabled: Boolean(clientId()),
      usersCount: 0,
      orgsCount: 0,
      roles: [],
    };
  }
  const [uRes, oRes, roles] = await Promise.all([
    workosFetch('/user_management/users?limit=25'),
    workosFetch('/organizations?limit=25'),
    listWorkosRoles(),
  ]);
  return {
    configured: Boolean(uRes.ok || oRes.ok),
    authkitEnabled: Boolean(clientId()),
    usersCount: Array.isArray(uRes.data?.data) ? uRes.data.data.length : 0,
    orgsCount: Array.isArray(oRes.data?.data) ? oRes.data.data.length : 0,
    roles,
    users: Array.isArray(uRes.data?.data)
      ? uRes.data.data.map((u) => ({
          id: u.id,
          email: u.email,
          firstName: u.first_name,
          lastName: u.last_name,
          emailVerified: Boolean(u.email_verified),
          createdAt: u.created_at,
          metadata: u.metadata || {},
        }))
      : [],
    error: !uRes.ok ? (uRes.data?.message || uRes.error) : undefined,
  };
}

function sanitizeAuthKitUrl(raw, fallback) {
  const candidate = String(raw || fallback || '').trim();
  try {
    const u = new URL(candidate);
    if (u.protocol === 'https:' && (u.hostname.endsWith('.authkit.app') || u.hostname === 'api.workos.com')) {
      return u.toString();
    }
  } catch {}
  return fallback;
}

export function getAuthKitUrls() {
  return {
    signUpUrl: sanitizeAuthKitUrl(process.env.WORKOS_AUTHKIT_SIGNUP_URL, 'https://urbane-coffee-48-staging.authkit.app/signup'),
    inviteUrl: sanitizeAuthKitUrl(process.env.WORKOS_AUTHKIT_INVITE_URL, 'https://urbane-coffee-48-staging.authkit.app/invite'),
    resetPasswordUrl: sanitizeAuthKitUrl(process.env.WORKOS_AUTHKIT_RESET_PASSWORD_URL, 'https://urbane-coffee-48-staging.authkit.app/reset-password'),
  };
}

export function getWorkosLogoutUrl({ sessionId, returnTo } = {}) {
  if (!sessionId) return null;
  const params = new URLSearchParams({ session_id: String(sessionId) });
  if (returnTo) params.set('return_to', String(returnTo));
  return `${WORKOS_BASE}/user_management/sessions/logout?${params.toString()}`;
}

export function getAuthKitAuthorizeUrl({ redirectUri, state, screenHint, invitationToken, loginHint, organizationId } = {}) {
  const cid = clientId();
  if (!cid || !redirectUri) return null;
  const params = new URLSearchParams({
    client_id: cid,
    redirect_uri: redirectUri,
    response_type: 'code',
    provider: 'authkit',
  });
  if (state) params.set('state', state);
  if (screenHint === 'sign-up' || screenHint === 'sign-in') params.set('screen_hint', screenHint);
  if (invitationToken) params.set('invitation_token', invitationToken);
  if (loginHint) params.set('login_hint', loginHint);
  if (organizationId) params.set('organization_id', organizationId);
  return `${WORKOS_BASE}/user_management/authorize?${params.toString()}`;
}

export async function confirmWorkosPasswordReset({ token, newPassword }) {
  if (!apiKey()) return { ok: false, error: 'WORKOS_API_KEY not configured' };
  if (!token || !newPassword || String(newPassword).length < 8) {
    return { ok: false, error: 'Valid reset token and password (min 8 chars) required.' };
  }
  const res = await workosFetch('/user_management/password_reset/confirm', {
    method: 'POST',
    body: JSON.stringify({ token: String(token), new_password: String(newPassword) }),
  });
  if (!res.ok) {
    return { ok: false, error: res.data?.message || res.error || 'Password reset link invalid or expired.' };
  }
  return { ok: true, user: res.data?.user || null };
}

export async function authenticateAuthKitCode({ code }) {
  const cid = clientId();
  const key = apiKey();
  if (!cid || !key || !code) return { ok: false, error: 'AuthKit Client ID or code missing' };
  const res = await workosFetch('/user_management/authenticate', {
    method: 'POST',
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: cid,
      client_secret: key,
      code,
    }),
  });
  if (!res.ok || !res.data?.user) {
    return { ok: false, error: res.data?.message || res.error || 'WorkOS AuthKit exchange failed' };
  }
  const claims = decodeJwtPayload(res.data.access_token);
  const user = res.data.user;
  let membershipRole = '';
  let membershipOrgId = res.data.organization_id || claims?.org_id || null;
  if (!claims?.role && user?.id) {
    const memRes = await workosFetch(`/user_management/organization_memberships?user_id=${encodeURIComponent(user.id)}`);
    const memberships = Array.isArray(memRes.data?.data) ? memRes.data.data : [];
    const adminMembership = memberships.find((m) => String(m.role?.slug || '').toLowerCase() === 'admin');
    const chosen = adminMembership || memberships[0];
    if (chosen) {
      membershipRole = String(chosen.role?.slug || '').toLowerCase();
      if (!membershipOrgId && chosen.organization_id) membershipOrgId = chosen.organization_id;
    }
  }
  const roleSlug = String(
    claims?.role
    || membershipRole
    || user?.metadata?.rbacRole
    || (user?.metadata?.role === 'hirer' || user?.metadata?.role === 'both' ? 'admin' : 'customer'),
  ).toLowerCase();
  return {
    ok: true,
    user,
    organizationId: membershipOrgId,
    workosSessionId: claims?.sid || null,
    rbacRole: roleSlug === 'admin' ? 'admin' : 'customer',
    permissions: Array.isArray(claims?.permissions) ? claims.permissions : rbacForMedigigRole(roleSlug === 'admin' ? 'hirer' : 'freelancer').permissions,
  };
}

function decodeJwtPayload(jwt) {
  if (!jwt || typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length < 2) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export async function provisionWorkosAccount({
  name,
  email,
  password,
  role = 'freelancer',
  city = '',
  practiceName = '',
  practiceType = '',
  medigigUserId = '',
}) {
  if (!apiKey()) return { ok: false, skipped: true };
  const parts = String(name || '').trim().split(/\s+/);
  const firstName = parts[0] || 'MediGig';
  const lastName = parts.slice(1).join(' ') || 'User';
  const rbac = rbacForMedigigRole(role);

  let workosUser = null;
  const userEmail = String(email || '').trim().toLowerCase();
  const metadata = {
    role: String(role || 'freelancer'),
    rbacRole: rbac.rbacRole,
    city: String(city || ''),
    platform: 'MediGig ZA',
  };

  let createRes = await workosFetch('/user_management/users', {
    method: 'POST',
    body: JSON.stringify({
      email: userEmail,
      ...(password ? { password: String(password) } : {}),
      first_name: firstName,
      last_name: lastName,
      email_verified: true,
      external_id: medigigUserId || undefined,
      metadata,
    }),
  });

  if (!createRes.ok && password && /password/i.test(JSON.stringify(createRes.data || ''))) {
    createRes = await workosFetch('/user_management/users', {
      method: 'POST',
      body: JSON.stringify({
        email: userEmail,
        first_name: firstName,
        last_name: lastName,
        email_verified: true,
        external_id: medigigUserId || undefined,
        metadata,
      }),
    });
  }

  if (createRes.ok && createRes.data?.id) {
    workosUser = createRes.data;
  } else {
    const lookupRes = await workosFetch(`/user_management/users?email=${encodeURIComponent(userEmail)}`);
    const existing = Array.isArray(lookupRes.data?.data) ? lookupRes.data.data[0] : null;
    if (existing?.id) {
      workosUser = existing;
      await workosFetch(`/user_management/users/${existing.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          ...(medigigUserId && !existing.external_id ? { external_id: medigigUserId } : {}),
          metadata,
        }),
      });
    }
  }

  let workosOrg = null;
  const targetOrgName = (role === 'hirer' || role === 'both') && practiceName
    ? String(practiceName).trim().slice(0, 120)
    : 'MediGig Professionals';

  if (workosUser?.id && targetOrgName) {
    const orgList = await workosFetch('/organizations?limit=50');
    const existingOrg = Array.isArray(orgList.data?.data)
      ? orgList.data.data.find((o) => String(o.name || '').toLowerCase() === targetOrgName.toLowerCase())
      : null;

    if (existingOrg?.id) {
      workosOrg = existingOrg;
    } else {
      const orgRes = await workosFetch('/organizations', {
        method: 'POST',
        body: JSON.stringify({
          name: targetOrgName,
          external_id: (role === 'hirer' || role === 'both') && medigigUserId ? `org_${medigigUserId}` : undefined,
          metadata: {
            practiceType: String(practiceType || ((role === 'hirer' || role === 'both') ? 'Private Practice' : 'Clinician Network')),
            city: String(city || ''),
          },
        }),
      });
      if (orgRes.ok && orgRes.data?.id) workosOrg = orgRes.data;
    }

    if (workosOrg?.id) {
      await workosFetch('/user_management/organization_memberships', {
        method: 'POST',
        body: JSON.stringify({
          user_id: workosUser.id,
          organization_id: workosOrg.id,
          role_slug: rbac.workosRoleSlug,
        }),
      });
    }
  }

  if (!workosUser?.id) {
    return {
      ok: false,
      error: createRes.data?.message || createRes.error || 'WorkOS user creation declined',
    };
  }

  return {
    ok: true,
    workosUserId: workosUser.id,
    workosOrgId: workosOrg?.id || null,
    rbacRole: rbac.rbacRole,
  };
}

export async function updateWorkosUserRbacRole({ workosUserId, medigigRole = 'freelancer' }) {
  if (!apiKey() || !workosUserId) return { ok: false, skipped: true };
  const rbac = rbacForMedigigRole(medigigRole);
  const uRes = await workosFetch(`/user_management/users/${encodeURIComponent(workosUserId)}`, {
    method: 'PUT',
    body: JSON.stringify({
      metadata: {
        role: String(medigigRole),
        rbacRole: rbac.rbacRole,
        platform: 'MediGig ZA',
      },
    }),
  });
  const memRes = await workosFetch(`/user_management/organization_memberships?user_id=${encodeURIComponent(workosUserId)}`);
  const memberships = Array.isArray(memRes.data?.data) ? memRes.data.data : [];
  for (const m of memberships) {
    await workosFetch(`/user_management/organization_memberships/${encodeURIComponent(m.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ role_slug: rbac.workosRoleSlug }),
    });
  }
  return { ok: uRes.ok, rbacRole: rbac.rbacRole };
}
