import type {
  AiReply, Announcement, Booking, Campaign, Freelancer, Hirer, HubData, IntegrationConfig,
  MeResponse, Notification, Post, ProfessionalCard, RbacInfo, RbacRole, Role, Transaction, User, Wallet,
} from './types';

// Session token is held strictly in JS memory; persistence across reloads uses HttpOnly cookie.
let inMemoryToken: string | null = null;

export class ApiError extends Error {
  status: number;
  payload: any;
  constructor(message: string, status: number, payload?: any) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

export const getToken = () => inMemoryToken;
export const setToken = (t: string | null) => {
  inMemoryToken = t;
};

async function request<T>(path: string, options: { method?: string; body?: any; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  const token = getToken();
  if (options.auth !== false && token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    credentials: 'same-origin',
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data as T;
}

export const api = {
  health: () => request<any>('/api/health', { auth: false }),
  stats: () => request<{ professionals: number; practices: number; gigs: number; paidOutCents: number; avgFillHours: number; cities: number }>('/api/stats', { auth: false }),

  authkitUrl: () => request<{ configured: boolean; url: string | null; callbackUrl: string; initiateLoginUrl?: string; signOutUrl?: string; signUpUrl?: string; inviteUrl?: string; resetPasswordUrl?: string }>('/api/auth/workos/authorize?format=json', { auth: false }),
  confirmPasswordReset: (token: string, newPassword: string) =>
    request<{ ok: boolean; email?: string | null }>('/api/auth/workos/reset-password', { method: 'POST', body: { token, newPassword }, auth: false }),
  login: (email: string, password: string) =>
    request<{ token: string; user: User; rbac?: RbacInfo }>('/api/auth/login', { method: 'POST', body: { email, password } }),
  register: (body: Record<string, any>) =>
    request<{ token: string; user: User; rbac?: RbacInfo; workos?: any }>('/api/auth/register', { method: 'POST', body }),
  logout: () => request<{ ok: boolean; workosLogoutUrl?: string | null }>('/api/auth/logout', { method: 'POST' }),
  me: () => request<MeResponse>('/api/me'),

  updateProfile: (body: Partial<User>) => request<{ user: User }>('/api/profile', { method: 'PUT', body }),
  updateFreelancer: (body: Partial<Freelancer>) => request<{ freelancer: Freelancer }>('/api/profile/freelancer', { method: 'PUT', body }),
  updateHirer: (body: Partial<Hirer>) => request<{ hirer: Hirer }>('/api/profile/hirer', { method: 'PUT', body }),

  freelancers: (params: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '' && v !== null) q.set(k, String(v));
    return request<{ results: ProfessionalCard[]; total: number; origin: string; professions: string[] }>(`/api/freelancers?${q.toString()}`);
  },
  professional: (id: string) => request<{ professional: ProfessionalCard }>(`/api/freelancers/${id}`),

  bookings: () => request<{ bookings: Booking[] }>('/api/bookings'),
  createBooking: (body: Record<string, any>) => request<{ booking: Booking; wallet: Wallet }>('/api/bookings', { method: 'POST', body }),
  bookingAction: (id: string, action: string, body: Record<string, any> = {}) =>
    request<{ booking: Booking; wallet?: Wallet }>(`/api/bookings/${id}/${action}`, { method: 'POST', body }),

  wallet: () => request<{ wallet: Wallet; transactions: Transaction[]; paymentMethods: any[]; earningsByMonth: Record<string, number>; feeRate: number }>('/api/wallet'),
  topUp: (amountCents: number, method: string) => request<{ wallet: Wallet; reference: string }>('/api/wallet/topup', { method: 'POST', body: { amountCents, method } }),
  withdraw: (amountCents: number, bank: string) => request<{ wallet: Wallet; bank: string }>('/api/wallet/withdraw', { method: 'POST', body: { amountCents, bank } }),
  addPaymentMethod: (body: Record<string, any>) => request<{ paymentMethods: any[] }>('/api/wallet/payment-methods', { method: 'POST', body }),

  notifications: () => request<{ notifications: Notification[]; unread: number }>('/api/notifications'),
  readNotifications: (body: { all?: boolean; ids?: string[] }) => request<{ ok: boolean }>('/api/notifications/read', { method: 'POST', body }),

  upload: (file: { name: string; mime: string; data: string; kind?: 'avatar' | 'cert' }) => request<{ url: string; name: string; size: number }>('/api/uploads', { method: 'POST', body: file }),

  posts: () => request<{ posts: Post[] }>('/api/posts'),
  createPost: (body: Record<string, any>) => request<{ post: Post }>('/api/posts', { method: 'POST', body }),
  requestPost: (id: string) => request<{ booking: Booking }>(`/api/posts/${id}/request`, { method: 'POST' }),

  aiStatus: () => request<{ configured: boolean; provider: string; model: string; lastOk: any; features: string[] }>('/api/ai/status', { auth: false }),
  copilot: (message: string, history: { role: string; text: string }[] = []) =>
    request<AiReply>('/api/ai/copilot', { method: 'POST', body: { message, history } }),
  brief: (body: Record<string, any>) => request<{ brief: string; provider: string; model: string }>('/api/ai/brief', { method: 'POST', body }),

  hub: () => request<HubData>('/api/hub'),
  postAnnouncement: (body: { title: string; body: string; category?: string; kudosTo?: string; pdfUrl?: string }) =>
    request<{ announcement: Announcement }>('/api/hub/announcements', { method: 'POST', body }),
  sendCampaign: (body: { channel: string; targetCity: string; targetProfession: string; subject: string; message: string }) =>
    request<{ campaign: Campaign }>('/api/hub/campaigns', { method: 'POST', body }),
  invitePro: (body: { freelancerId: string; title: string; city?: string }) =>
    request<{ ok: boolean; invited: string }>('/api/hub/invite', { method: 'POST', body }),
  scanExpiry: () => request<{ alerted: number }>('/api/hub/expiry-scan', { method: 'POST', body: {} }),
  saveIntegrations: (body: Partial<IntegrationConfig>) =>
    request<{ integrations: IntegrationConfig }>('/api/hub/integrations', { method: 'PUT', body }),
  submitDemoLead: (body: { name: string; email: string; organization?: string; staffSize?: string }) =>
    request<{ ok: boolean }>('/api/demo-leads', { method: 'POST', body, auth: false }),

  workosStatus: () => request<{ configured: boolean; authkitEnabled?: boolean; callbackUrl?: string; usersCount: number; orgsCount: number; roles?: { id: string; slug: string; name: string; description?: string; permissions: string[] }[]; users: { id: string; email: string; firstName: string; lastName: string; emailVerified: boolean; createdAt: string; metadata?: Record<string, any> }[]; error?: string }>('/api/workos/status'),
  workosRoles: () => request<{ roles: { id: string; slug: string; name: string; description?: string; permissions: string[] }[]; currentRbac: RbacInfo; authkitEnabled: boolean; callbackUrl: string; initiateLoginUrl?: string; signOutUrl?: string; signUpUrl?: string; inviteUrl?: string; resetPasswordUrl?: string }>('/api/workos/roles'),
  adminOverview: () => request<{ authorized: boolean; rbacRole: RbacRole; managedUsers: { id: string; name: string; email: string; role: Role; rbacRole: RbacRole; landingPath: string; city: string; workosUserId: string | null }[]; workosRoles: any[]; metrics: any }>('/api/admin/overview'),
  assignRbacRole: (userId: string, rbacRole: RbacRole) => request<{ user: User; rbac: RbacInfo; workos: any }>('/api/admin/assign-role', { method: 'POST', body: { userId, rbacRole } }),
  provisionUser: (body: { name: string; email: string; password: string; role: Role; city: string; phone?: string; profession?: string; specialty?: string; dailyRateCents?: number; practiceName?: string; practiceType?: string }) =>
    request<{ user: User; workos: { provisioned: boolean; userId: string | null; orgId: string | null; error?: string } }>('/api/hub/provision-user', { method: 'POST', body }),

  resetDemo: () => request<{ ok: boolean }>('/api/demo/reset', { method: 'POST' }),
};

export type { Role, RbacRole, RbacInfo };
