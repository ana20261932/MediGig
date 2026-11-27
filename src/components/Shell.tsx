import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeftRight, Bell, CalendarDays, ChevronDown, FileSearch, FileText,
  Home, LogOut, Search, Settings, ShieldCheck, Sparkles, UserRound, Users, Wallet,
} from 'lucide-react';
import { useApp, type View } from '../lib/context';
import { cn } from '../lib/utils';
import { Avatar, Button, Logo } from './ui';

interface NavEntry {
  view: View;
  label: string;
  short: string;
  icon: React.ReactNode;
}

const WORK_NAV: NavEntry[] = [
  { view: 'home', label: 'Overview', short: 'Overview', icon: <Home className="h-[17px] w-[17px]" /> },
  { view: 'discover', label: 'Shifts for you', short: 'Shifts', icon: <Search className="h-[17px] w-[17px]" /> },
  { view: 'bookings', label: 'My schedule', short: 'Schedule', icon: <CalendarDays className="h-[17px] w-[17px]" /> },
  { view: 'wallet', label: 'Earnings', short: 'Earnings', icon: <Wallet className="h-[17px] w-[17px]" /> },
  { view: 'profile', label: 'Documents', short: 'Docs', icon: <FileText className="h-[17px] w-[17px]" /> },
  { view: 'hub', label: 'Operations Hub', short: 'Hub', icon: <FileSearch className="h-[17px] w-[17px]" /> },
];

const HIRE_NAV: NavEntry[] = [
  { view: 'home', label: 'Overview', short: 'Overview', icon: <Home className="h-[17px] w-[17px]" /> },
  { view: 'discover', label: 'My shifts', short: 'Shifts', icon: <Search className="h-[17px] w-[17px]" /> },
  { view: 'bookings', label: 'Applicants', short: 'Applicants', icon: <Users className="h-[17px] w-[17px]" /> },
  { view: 'wallet', label: 'Payments & escrow', short: 'Payments', icon: <Wallet className="h-[17px] w-[17px]" /> },
  { view: 'profile', label: 'Compliance', short: 'Compliance', icon: <ShieldCheck className="h-[17px] w-[17px]" /> },
  { view: 'hub', label: 'Operations Hub', short: 'Hub', icon: <FileSearch className="h-[17px] w-[17px]" /> },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, view, setView, mode, setMode, setAiOpen, logout } = useApp();
  const user = me?.user;
  const unread = me?.unread || 0;
  const [menu, setMenu] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);

  useEffect(() => {
    setMenu(false);
  }, [view]);

  if (!user) return <>{children}</>;

  const navItems = mode === 'hire' ? HIRE_NAV : WORK_NAV;
  const isBoth = user.role === 'both';
  const roleSubtitle = mode === 'hire'
    ? (me?.hirer?.practiceName || 'Healthcare Facility')
    : [me?.freelancer?.profession, me?.freelancer?.specialty].filter(Boolean).join(' · ') || 'Clinician';

  return (
    <div className="relative min-h-screen bg-[#f5faf7]">
      {/* Desktop sidebar matching reference architecture */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[236px] flex-col bg-[#062e28] text-white lg:flex">
        <div className="flex h-16 items-center px-5">
          <Logo dark />
        </div>

        <nav className="mt-2 flex-1 space-y-1 px-3">
          {navItems.map((item) => {
            const active = view === item.view || (view === 'notifications' && item.view === 'home');
            return (
              <button
                key={item.view}
                onClick={() => setView(item.view)}
                className={cn(
                  'group flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors',
                  active
                    ? 'bg-white/[0.13] text-white'
                    : 'text-mint-100/70 hover:bg-white/[0.06] hover:text-white',
                )}
              >
                <span className={cn('shrink-0 transition-colors', active ? 'text-white' : 'text-mint-200/60 group-hover:text-white')}>
                  {item.icon}
                </span>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-auto space-y-2.5 px-3 pb-3 pt-2">
          {isBoth && (
            <button
              onClick={() => setMode(mode === 'hire' ? 'work' : 'hire')}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[12px] font-semibold text-white whitespace-nowrap transition hover:bg-white/10"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 shrink-0" />
              {mode === 'hire' ? 'Switch to professional view' : 'Switch to hirer view'}
            </button>
          )}

          <button
            onClick={() => setAiOpen(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white/[0.08] px-3 py-2 text-[12px] font-semibold text-mint-100 whitespace-nowrap transition hover:bg-white/[0.14] hover:text-white"
          >
            <Sparkles className="h-3.5 w-3.5 text-brand-400" />
            Ask MediGig Copilot
          </button>

          <div className="relative border-t border-white/10 pt-2.5">
            <button
              onClick={() => setMenu((v) => !v)}
              className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-white/[0.06]"
            >
              <Avatar name={user.name} src={user.avatarUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-bold text-white">{user.name}</div>
                <div className="truncate text-[10px] text-mint-200/60">{roleSubtitle}</div>
              </div>
              <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 text-mint-200/50 transition', menu && 'rotate-180')} />
            </button>

            <AnimatePresence>
              {menu && (
                <motion.div
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  className="absolute bottom-14 left-0 right-0 rounded-xl border border-white/10 bg-[#04211d] p-1.5 shadow-2xl"
                >
                  <button
                    onClick={() => setView('profile')}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] font-medium text-mint-100/85 hover:bg-white/10 hover:text-white"
                  >
                    <Settings className="h-3.5 w-3.5" /> Account & credentials
                  </button>
                  <button
                    onClick={() => setView('notifications')}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] font-medium text-mint-100/85 hover:bg-white/10 hover:text-white"
                  >
                    <Bell className="h-3.5 w-3.5" /> Notifications {unread > 0 ? `(${unread})` : ''}
                  </button>
                  <button
                    onClick={logout}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[12px] font-medium text-rose-300 hover:bg-rose-500/15"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 border-b border-teal-900/10 bg-white/85 backdrop-blur-md lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Logo />
          <div className="flex items-center gap-2">
            {isBoth && (
              <button
                onClick={() => setMode(mode === 'hire' ? 'work' : 'hire')}
                className="rounded-lg border border-teal-900/15 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink-900"
              >
                {mode === 'hire' ? 'Pro view' : 'Hirer view'}
              </button>
            )}
            <button
              onClick={() => setView('notifications')}
              className="relative rounded-lg border border-teal-900/15 bg-white p-2 text-ink-800"
              aria-label="Notifications"
            >
              <Bell className="h-4 w-4" />
              {unread > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-ink-950">
                  {unread}
                </span>
              )}
            </button>
            <button onClick={() => setMobileMenu((v) => !v)} aria-label="Account menu">
              <Avatar name={user.name} src={user.avatarUrl} size="xs" />
            </button>
          </div>
        </div>
        <AnimatePresence>
          {mobileMenu && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="overflow-hidden border-t border-teal-900/10 bg-white px-4 py-3"
            >
              <div className="mb-2 text-[12px] font-bold text-ink-950">{user.name} · {roleSubtitle}</div>
              <div className="flex flex-wrap gap-2">
                <Button size="xs" variant="soft" onClick={() => { setView('hub'); setMobileMenu(false); }}>Operations Hub</Button>
                <Button size="xs" variant="soft" onClick={() => { setView('profile'); setMobileMenu(false); }}>{mode === 'hire' ? 'Compliance' : 'Documents'}</Button>
                <Button size="xs" variant="soft" onClick={() => { setView('wallet'); setMobileMenu(false); }}>{mode === 'hire' ? 'Payments' : 'Earnings'}</Button>
                <Button size="xs" variant="outline" onClick={logout}>Sign out</Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </header>

      {/* Compact Desktop Top Bar */}
      <header className="sticky top-0 z-30 hidden h-14 items-center justify-between border-b border-teal-900/8 bg-[#f5faf7]/90 px-8 backdrop-blur-md lg:flex lg:pl-[264px]">
        <div className="flex items-center gap-2 text-[12px] font-medium text-slate-500">
          <span className="font-semibold text-ink-950">
            {navItems.find((n) => n.view === view)?.label || (view === 'notifications' ? 'Notifications' : 'Overview')}
          </span>
          <span aria-hidden="true">/</span>
          <span>{roleSubtitle}</span>
          {user.workosUserId && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-teal-700">WorkOS Verified</span>
            </>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setView('notifications')}
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-teal-900/10 bg-white text-ink-800 transition hover:bg-mint-50"
            aria-label="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unread > 0 && (
              <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-400 px-1 text-[9px] font-bold text-ink-950">
                {unread}
              </span>
            )}
          </button>
          <button
            onClick={() => setAiOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-teal-900/15 bg-white px-3 py-1.5 text-[12px] font-semibold text-ink-900 transition hover:bg-mint-50"
          >
            <Sparkles className="h-3.5 w-3.5 text-teal-700" />
            Copilot
          </button>
          <button onClick={() => setView('profile')} className="inline-flex items-center gap-2 rounded-lg py-1 pr-1 transition hover:opacity-80">
            <Avatar name={user.name} src={user.avatarUrl} size="sm" />
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1360px] px-4 pb-28 pt-5 sm:px-6 lg:pl-[264px] lg:pr-8 lg:pb-12 lg:pt-6">
        {children}
      </main>

      {/* Mobile bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-teal-900/10 bg-white/95 backdrop-blur-md safe-bottom lg:hidden">
        <div className="mx-auto flex max-w-lg items-end justify-around px-2 pt-1.5">
          {navItems.slice(0, 2).map((item) => (
            <MobileNav key={item.view} item={item} active={view === item.view} onClick={() => setView(item.view)} />
          ))}
          <button
            onClick={() => setAiOpen(true)}
            className="-mt-5 grid h-12 w-12 place-items-center rounded-full bg-[#062e28] text-brand-400 shadow-lg transition active:scale-95"
            aria-label="Open AI copilot"
          >
            <Sparkles className="h-5 w-5" />
          </button>
          {navItems.slice(2, 4).map((item) => (
            <MobileNav key={item.view} item={item} active={view === item.view} onClick={() => setView(item.view)} />
          ))}
        </div>
      </nav>
    </div>
  );
}

function MobileNav({
  item,
  active,
  onClick,
}: {
  item: { label: string; short: string; icon: React.ReactNode };
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-16 flex-col items-center gap-1 py-1.5 text-[10px] font-semibold transition',
        active ? 'text-teal-800' : 'text-slate-400',
      )}
    >
      <span className={cn('grid h-7 w-7 place-items-center rounded-lg transition', active ? 'bg-mint-100 text-teal-800' : 'text-slate-400')}>
        {item.icon}
      </span>
      {item.short}
    </button>
  );
}
