import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setToken } from './api';
import type { MeResponse, ProfessionalCard, RbacRole, Role } from './types';
import type { Mode } from './types';

export type View = 'home' | 'discover' | 'bookings' | 'wallet' | 'profile' | 'notifications' | 'hub';
export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: string;
  text: string;
  tone: ToastTone;
}

interface AppState {
  me: MeResponse | null;
  loading: boolean;
  rbacRole: RbacRole;
  landingPath: '/admin-dashboard' | '/customer-dashboard';
  mode: Mode;
  setMode: (m: Mode) => void;
  view: View;
  setView: (v: View) => void;
  focusBooking: string | null;
  setFocusBooking: (id: string | null) => void;
  authOpen: boolean;
  authRole: Role;
  authIntent: 'signin' | 'signup' | 'reset';
  resetToken: string;
  clearResetToken: () => void;
  openAuth: (opts?: { role?: Role; intent?: 'signin' | 'signup' | 'reset' }) => void;
  closeAuth: () => void;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: Record<string, any>) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<MeResponse | null>;
  signedIn: boolean;
  toasts: Toast[];
  toast: (text: string, tone?: ToastTone) => void;
  dismissToast: (id: string) => void;
  aiOpen: boolean;
  setAiOpen: (v: boolean) => void;
  hireTarget: ProfessionalCard | null;
  setHireTarget: (p: ProfessionalCard | null) => void;
  topUpOpen: boolean;
  setTopUpOpen: (v: boolean) => void;
}

const Ctx = createContext<AppState | null>(null);

function pathForView(v: View, rbacRole: RbacRole, mode: Mode): string {
  if (v === 'home') {
    if (rbacRole === 'admin' && mode === 'hire') return '/admin-dashboard';
    return '/customer-dashboard';
  }
  return `/${v}`;
}

function viewFromPath(pathname: string): View {
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (clean === '/admin-dashboard' || clean === '/customer-dashboard' || clean === '/') return 'home';
  const slug = clean.slice(1) as View;
  if (['discover', 'bookings', 'wallet', 'profile', 'notifications', 'hub'].includes(slug)) return slug;
  return 'home';
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<MeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setModeState] = useState<Mode>('hire');
  const [view, setViewState] = useState<View>(() => (typeof window !== 'undefined' ? viewFromPath(window.location.pathname) : 'home'));
  const [focusBooking, setFocusBooking] = useState<string | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authRole, setAuthRole] = useState<Role>('freelancer');
  const [authIntent, setAuthIntent] = useState<'signin' | 'signup' | 'reset'>('signup');
  const [resetToken, setResetToken] = useState('');
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [aiOpen, setAiOpen] = useState(false);
  const [hireTarget, setHireTarget] = useState<ProfessionalCard | null>(null);
  const [topUpOpen, setTopUpOpen] = useState(false);

  const toast = useCallback((text: string, tone: ToastTone = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4600);
  }, []);

  const dismissToast = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const rbacRole: RbacRole = me?.rbac?.role || (me?.user?.role === 'hirer' || me?.user?.role === 'both' ? 'admin' : 'customer');
  const landingPath: '/admin-dashboard' | '/customer-dashboard' = rbacRole === 'admin' ? '/admin-dashboard' : '/customer-dashboard';

  const replaceUrl = useCallback((path: string) => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== path) {
      window.history.replaceState(null, '', path);
    }
  }, []);

  const pushUrl = useCallback((path: string) => {
    if (typeof window === 'undefined') return;
    if (window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.me();
      if (!data?.user) {
        setToken(null);
        setMe(null);
        return null;
      }
      setMe(data);
      return data;
    } catch (err: any) {
      if (err?.status === 401 || err?.status === 403) {
        setToken(null);
        setMe(null);
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams(window.location.search);
          const authErr = params.get('auth_error');
          if (authErr) {
            toast(
              authErr === 'invalid_state'
                ? 'WorkOS sign-in link expired or invalid. Please sign in again.'
                : 'WorkOS AuthKit sign-in could not be completed. Please try again.',
              'error',
            );
            params.delete('auth_error');
            const nextSearch = params.toString();
            window.history.replaceState(null, '', window.location.pathname + (nextSearch ? `?${nextSearch}` : ''));
            setAuthIntent('signin');
            setAuthOpen(true);
          }
        }
        await refresh();
      } catch (err) {
        console.error('Session initialization error:', err);
      } finally {
        if (active) setLoading(false);
      }
    })();
    const timer = setTimeout(() => {
      if (active) setLoading(false);
    }, 2500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refresh, toast]);

  // Enforce RBAC route guards on /admin-dashboard vs /customer-dashboard
  const enforceRouteGuard = useCallback((pathname: string, currentMe: MeResponse | null) => {
    const clean = pathname.replace(/\/+$/, '') || '/';
    if (!currentMe?.user) {
      if (clean === '/signup') {
        replaceUrl('/');
        setAuthIntent('signup');
        setAuthOpen(true);
        return;
      }
      if (clean === '/reset-password') {
        const tok = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('token') || '' : '';
        replaceUrl('/');
        if (tok) {
          setResetToken(tok);
          setAuthIntent('reset');
          setAuthOpen(true);
        } else {
          setAuthIntent('signin');
          setAuthOpen(true);
        }
        return;
      }
      if (clean === '/admin-dashboard' || clean === '/customer-dashboard') {
        replaceUrl('/');
        setAuthIntent('signin');
        setAuthOpen(true);
        toast('Sign in to open your protected dashboard.', 'info');
      }
      return;
    }

    const userRbac: RbacRole = currentMe.rbac?.role || (currentMe.user.role === 'hirer' || currentMe.user.role === 'both' ? 'admin' : 'customer');
    const canDual = currentMe.user.role === 'both';

    if (clean === '/admin-dashboard' && userRbac !== 'admin') {
      replaceUrl('/customer-dashboard');
      setModeState('work');
      setViewState('home');
      toast('Access denied: Admin role required. Redirected to /customer-dashboard.', 'error');
      return;
    }

    if (clean === '/customer-dashboard') {
      if (userRbac === 'admin' && !canDual) {
        replaceUrl('/admin-dashboard');
        setModeState('hire');
        setViewState('home');
        return;
      }
      setModeState('work');
      setViewState('home');
      return;
    }

    if (clean === '/admin-dashboard') {
      setModeState('hire');
      setViewState('home');
      return;
    }

    if (clean === '/') {
      const targetMode: Mode = currentMe.user.role === 'freelancer' ? 'work' : 'hire';
      setModeState(targetMode);
      replaceUrl(pathForView('home', userRbac, targetMode));
      setViewState('home');
      return;
    }

    setViewState(viewFromPath(clean));
  }, [replaceUrl, toast]);

  useEffect(() => {
    if (loading) return;
    enforceRouteGuard(window.location.pathname, me);
  }, [loading, me?.user?.id, me?.user?.role, enforceRouteGuard]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => enforceRouteGuard(window.location.pathname, me);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [me, enforceRouteGuard]);

  useEffect(() => {
    if (!me?.user) return;
    const t = setInterval(() => { refresh(); }, 60000);
    return () => clearInterval(t);
  }, [me?.user?.id, refresh]);

  const setMode = useCallback((nextMode: Mode) => {
    if (!me?.user) return;
    if (nextMode === 'hire' && rbacRole !== 'admin') {
      replaceUrl('/customer-dashboard');
      toast('Access denied: Admin role required to open Hirer Dashboard.', 'error');
      return;
    }
    setModeState(nextMode);
    if (view === 'home') {
      pushUrl(pathForView('home', rbacRole, nextMode));
    }
  }, [me?.user, rbacRole, view, pushUrl, replaceUrl, toast]);

  const setView = useCallback((nextView: View) => {
    setViewState(nextView);
    if (me?.user) {
      pushUrl(pathForView(nextView, rbacRole, mode));
    }
  }, [me?.user, rbacRole, mode, pushUrl]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.login(email, password);
    setToken(res.token);
    const data = await api.me();
    const role: RbacRole = data?.rbac?.role || res.rbac?.role || (res.user.role === 'freelancer' ? 'customer' : 'admin');
    const nextMode: Mode = role === 'admin' ? 'hire' : 'work';
    setModeState(nextMode);
    setViewState('home');
    setMe(data);
    setAuthOpen(false);
    pushUrl(role === 'admin' ? '/admin-dashboard' : '/customer-dashboard');
    toast(`Welcome back, ${res.user.name.split(' ')[0]} · ${role === 'admin' ? 'Admin' : 'Customer'} access verified.`, 'success');
  }, [pushUrl, toast]);

  const register = useCallback(async (payload: Record<string, any>) => {
    const res = await api.register(payload);
    setToken(res.token);
    const data = await api.me();
    const role: RbacRole = data?.rbac?.role || res.rbac?.role || (res.user.role === 'freelancer' ? 'customer' : 'admin');
    const nextMode: Mode = role === 'admin' ? 'hire' : 'work';
    setModeState(nextMode);
    setViewState('home');
    setMe(data);
    setAuthOpen(false);
    pushUrl(role === 'admin' ? '/admin-dashboard' : '/customer-dashboard');
    toast(`Account created with WorkOS ${role} role — routed to ${role === 'admin' ? '/admin-dashboard' : '/customer-dashboard'}.`, 'success');
  }, [pushUrl, toast]);

  const logout = useCallback(async () => {
    let workosLogoutUrl: string | null = null;
    try {
      const res = await api.logout();
      workosLogoutUrl = res?.workosLogoutUrl || null;
    } catch {}
    setToken(null);
    setMe(null);
    setViewState('home');
    setAiOpen(false);
    replaceUrl('/');
    if (workosLogoutUrl && typeof window !== 'undefined' && window.self === window.top) {
      try {
        const u = new URL(workosLogoutUrl);
        if (u.protocol === 'https:' && u.hostname === 'api.workos.com') {
          window.location.assign(u.toString());
          return;
        }
      } catch {}
    }
    toast('Signed out.', 'info');
  }, [replaceUrl, toast]);

  const clearResetToken = useCallback(() => setResetToken(''), []);

  const openAuth = useCallback((opts?: { role?: Role; intent?: 'signin' | 'signup' | 'reset' }) => {
    if (opts?.role) setAuthRole(opts.role);
    setAuthIntent(opts?.intent || 'signup');
    setAuthOpen(true);
  }, []);
  const closeAuth = useCallback(() => setAuthOpen(false), []);

  const value = useMemo<AppState>(() => ({
    me, loading, rbacRole, landingPath, mode, setMode, view, setView, focusBooking, setFocusBooking,
    authOpen, authRole, authIntent, resetToken, clearResetToken, openAuth, closeAuth, login, register, logout, refresh,
    signedIn: !!me?.user, toasts, toast, dismissToast, aiOpen, setAiOpen, hireTarget, setHireTarget,
    topUpOpen, setTopUpOpen,
  }), [me, loading, rbacRole, landingPath, mode, setMode, view, setView, focusBooking, authOpen, authRole, authIntent, resetToken, clearResetToken, openAuth, closeAuth, login, register, logout, refresh, toasts, toast, dismissToast, aiOpen, hireTarget, topUpOpen]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
