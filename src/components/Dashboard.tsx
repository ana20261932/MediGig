import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check, ChevronRight, MessageSquare, Plus, Stethoscope, UserPlus,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/context';
import {
  addDaysIso, cn, fmtDate, fmtRange, greeting, todayIso, zar, zarShort, CITIES, PROFESSIONS,
} from '../lib/utils';
import type { Booking, HubData, Post, Role } from '../lib/types';
import { Avatar, Button, EmptyState, Field, Input, Modal, Select } from './ui';
import { EarningsChart, NumberTicker } from './effects';
import { PostShiftModal } from './PostShiftModal';

type ShiftFilter = 'all' | 'attention' | 'open' | 'filled';

export function Dashboard() {
  const { me, mode, setMode, setView, refresh, toast, setFocusBooking } = useApp();
  const user = me?.user;
  const wallet = me?.wallet;

  const [bookings, setBookings] = useState<Booking[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [earningsByMonth, setEarningsByMonth] = useState<Record<string, number>>({});
  const [hub, setHub] = useState<HubData | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [postOpen, setPostOpen] = useState(false);
  const [shiftFilter, setShiftFilter] = useState<ShiftFilter>('all');

  // WorkOS team/user provisioning modal (for second approver / team onboarding)
  const [provisionOpen, setProvisionOpen] = useState(false);
  const [provBusy, setProvBusy] = useState(false);
  const [provForm, setProvForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'hirer' as Role,
    city: 'Johannesburg',
    profession: 'Registered Nurse',
    specialty: 'General Ward',
    practiceName: '',
  });

  const load = useCallback(async () => {
    try {
      const [b, p, w, h] = await Promise.all([
        api.bookings(),
        api.posts(),
        api.wallet(),
        api.hub().catch(() => null),
      ]);
      setBookings(b.bookings || []);
      setPosts(p.posts || []);
      setEarningsByMonth(w.earningsByMonth || {});
      if (h) setHub(h);
    } catch (err: any) {
      toast(err?.message || 'Could not load your dashboard.', 'error');
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const act = async (b: Booking, action: string, label: string) => {
    setBusyId(b.id);
    try {
      await api.bookingAction(b.id, action);
      toast(label, 'success');
      await refresh();
      await load();
    } catch (err: any) {
      toast(err?.message || 'That action could not be completed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (!user) return null;

  const isHiring = mode === 'hire';
  const isBoth = user.role === 'both';
  const firstName = user.name.replace(/^(Dr\.?|Prof\.?)\s+/i, '').split(' ')[0];

  const mine = bookings.filter((b) => b.hirerId === user.id || b.freelancerId === user.id);
  const incomingRequests = mine.filter((b) => (
    isHiring
      ? b.hirerId === user.id && b.status === 'requested'
      : b.freelancerId === user.id && b.status === 'pending_response'
  ));
  const proUpcoming = mine
    .filter((b) => b.freelancerId === user.id && ['accepted', 'in_progress', 'pending_response', 'requested'].includes(b.status))
    .sort((a, b) => a.dateStart.localeCompare(b.dateStart));
  const proConfirmed = mine.filter((b) => b.freelancerId === user.id && ['accepted', 'in_progress'].includes(b.status));
  const proCompleted = mine.filter((b) => b.freelancerId === user.id && ['released', 'closed'].includes(b.status));
  const needsConfirmation = mine.filter((b) => b.hirerId === user.id && b.status === 'completed_by_pro');

  const hirerOpenPosts = posts.filter((p) => p.status === 'open' && (!user.id || p.hirerId === user.id || isHiring));
  const proMatchedPosts = useMemo(() => {
    const mySpec = (me?.freelancer?.specialty || '').toLowerCase();
    const myProf = (me?.freelancer?.profession || '').toLowerCase();
    return [...posts]
      .filter((p) => p.status === 'open')
      .sort((a, b) => {
        const aScore = (a.specialty?.toLowerCase().includes(mySpec) ? 2 : 0) + (a.profession?.toLowerCase() === myProf ? 1 : 0);
        const bScore = (b.specialty?.toLowerCase().includes(mySpec) ? 2 : 0) + (b.profession?.toLowerCase() === myProf ? 1 : 0);
        return bScore - aScore;
      })
      .slice(0, 4);
  }, [posts, me?.freelancer?.specialty, me?.freelancer?.profession]);

  const chart = useMemo(() => {
    const keys = Object.keys(earningsByMonth).sort().slice(-4);
    const out = keys.map((k) => {
      const d = new Date(`${k}-01T12:00:00`);
      return {
        label: d.toLocaleDateString('en-ZA', { month: 'short' }),
        value: Math.round((earningsByMonth[k] || 0) / 100),
      };
    });
    return out.length ? out : [{ label: 'Now', value: 0 }];
  }, [earningsByMonth]);

  const currentMonthEarnings = useMemo(() => {
    const ym = todayIso().slice(0, 7);
    const current = earningsByMonth[ym] || 0;
    if (current > 0) return current;
    return wallet?.totalEarnedCents || 0;
  }, [earningsByMonth, wallet?.totalEarnedCents]);

  const availability = me?.freelancer?.availableDates || [];
  const week = Array.from({ length: 7 }, (_, i) => {
    const iso = addDaysIso(todayIso(), i);
    return { iso, on: availability.includes(iso) };
  });

  const toggleDay = async (iso: string) => {
    if (!me?.freelancer) return;
    const next = week.find((d) => d.iso === iso)?.on
      ? availability.filter((d) => d !== iso)
      : [...availability, iso].sort();
    try {
      await api.updateFreelancer({ availableDates: next });
      await refresh();
    } catch (err: any) {
      toast(err?.message || 'Could not update availability.', 'error');
    }
  };

  // Profile / facility completion items matching both references
  const proTasks = useMemo(() => [
    { key: 'bio', title: 'Add a short bio', sub: 'Facilities read it when choosing between applicants.', done: Boolean(me?.freelancer?.bio) },
    { key: 'certs', title: 'Upload HPCSA / SANC registration', sub: 'Facilities can only confirm you while registration is on file.', done: (me?.freelancer?.certifications || []).length > 0 },
    { key: 'indemnity', title: 'Keep indemnity renewal current', sub: 'Ensure no credential expires within 30 days.', done: !(hub?.expiryAlerts || []).some((a) => a.userId === user.id) },
    { key: 'rate', title: 'Set your daily rate', sub: 'Transparent ZAR day rate held in escrow.', done: Boolean(me?.freelancer?.dailyRateCents) },
    { key: 'avail', title: 'Mark available dates', sub: 'Open your calendar so nearby clinics can match you.', done: availability.length > 0 },
    { key: 'avatar', title: 'Add a profile photo', sub: 'Optional verified photo helps shift coordinators at check-in.', done: Boolean(user.avatarUrl) },
  ], [me?.freelancer, hub?.expiryAlerts, user.id, user.avatarUrl, availability.length]);

  const proDoneCount = proTasks.filter((t) => t.done).length;

  const hirerTasks = useMemo(() => [
    { key: 'details', title: 'Facility details', sub: 'Name, registration, and address on file.', done: Boolean(me?.hirer?.practiceName && me?.hirer?.address), action: () => setView('profile') },
    { key: 'payment', title: 'Payment method', sub: 'Your escrow funding method is set up.', done: (me?.paymentMethods || []).length > 0 || (wallet?.balanceCents || 0) > 0, action: () => setView('wallet') },
    { key: 'wards', title: 'Describe your wards', sub: 'Clear ward descriptions help professionals decide faster.', done: posts.some((p) => p.hirerId === user.id && Boolean(p.notes)), action: () => setPostOpen(true) },
    { key: 'approver', title: 'Add a second approver', sub: 'Provision another coordinator or clinician account via WorkOS.', done: Boolean(user.workosUserId && (me?.hirer?.staffCount || 0) > 1), action: () => setProvisionOpen(true) },
  ], [me?.hirer, me?.paymentMethods, wallet?.balanceCents, posts, user.id, user.workosUserId, setView]);

  const hirerDoneCount = hirerTasks.filter((t) => t.done).length;

  // Hirer combined shifts table rows
  const hirerShiftRows = useMemo(() => {
    const postRows = hirerOpenPosts.map((p) => {
      const reqCount = mine.filter((b) => b.status === 'requested' && b.roleTitle.toLowerCase().includes(p.profession.toLowerCase())).length;
      const status: 'attention' | 'open' | 'filled' = reqCount === 0 ? 'attention' : 'open';
      return {
        id: p.id,
        kind: 'post' as const,
        role: p.title,
        ward: p.specialty || p.profession,
        whenDate: fmtDate(p.dateStart, { year: false }),
        whenTime: p.timeSlot,
        rateCents: p.rateCents,
        applicants: reqCount,
        status,
        statusLabel: reqCount === 0 ? 'No applicants' : 'Open',
      };
    });
    const bookingRows = mine
      .filter((b) => b.hirerId === user.id && ['accepted', 'in_progress', 'completed_by_pro'].includes(b.status))
      .slice(0, 4)
      .map((b) => ({
        id: b.id,
        kind: 'booking' as const,
        role: b.roleTitle,
        ward: b.shiftType || b.city,
        whenDate: fmtDate(b.dateStart, { year: false }),
        whenTime: b.timeSlot,
        rateCents: b.rateCents,
        applicants: 1,
        status: b.status === 'completed_by_pro' ? ('attention' as const) : ('filled' as const),
        statusLabel: b.status === 'completed_by_pro' ? 'Approve payout' : 'Filled',
      }));
    const all = [...postRows, ...bookingRows];
    if (shiftFilter === 'all') return all;
    return all.filter((r) => r.status === shiftFilter);
  }, [hirerOpenPosts, mine, user.id, shiftFilter]);

  async function submitProvision(e: React.FormEvent) {
    e.preventDefault();
    if (!user) return;
    setProvBusy(true);
    try {
      const res = await api.provisionUser({
        ...provForm,
        practiceName: provForm.practiceName || me?.hirer?.practiceName || `${user.name} Facility`,
      });
      toast(
        res.workos?.provisioned
          ? `${res.user.name} created and synced to WorkOS (${res.workos.userId}).`
          : `${res.user.name} created in MediGig.`,
        'success',
      );
      setProvisionOpen(false);
      setProvForm({
        name: '', email: '', password: '', role: 'hirer', city: user.city || 'Johannesburg',
        profession: 'Registered Nurse', specialty: 'General Ward', practiceName: '',
      });
      await refresh();
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not provision account.', 'error');
    } finally {
      setProvBusy(false);
    }
  }

  // Advisory cards
  const firstAlert = (hub?.expiryAlerts || []).find((a) => (isHiring ? true : a.userId === user.id)) || hub?.expiryAlerts?.[0];
  const nextShift = proUpcoming[0];
  const unstaffedPost = hirerOpenPosts.find((p) => !mine.some((b) => b.status === 'requested' && b.roleTitle.toLowerCase().includes(p.profession.toLowerCase())));

  return (
    <div className="space-y-6">
      {/* Top Workspace Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-teal-900/10 pb-5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-teal-800">
            <span>{isHiring ? 'Admin Dashboard' : 'Customer Dashboard'}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-mono text-[10px] font-medium normal-case tracking-normal text-slate-500">
              {isHiring ? '/admin-dashboard' : '/customer-dashboard'}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-medium normal-case tracking-normal text-slate-500">
              {new Date().toLocaleDateString('en-ZA', { weekday: 'long', day: 'numeric', month: 'long' })}
            </span>
          </div>
          <h1 className="mt-1.5 text-[28px] font-extrabold leading-tight tracking-tight text-ink-950 sm:text-[32px]" style={{ textWrap: 'balance' }}>
            {isHiring ? `${greeting()}, ${firstName}` : `Hi ${firstName}, here's your week`}
          </h1>
          <p className="mt-1 max-w-2xl text-[14px] text-slate-600">
            {isHiring
              ? `${hirerOpenPosts.length} open shift${hirerOpenPosts.length === 1 ? '' : 's'} active, and ${incomingRequests.length} applicant${incomingRequests.length === 1 ? '' : 's'} waiting for your decision.`
              : nextShift
                ? `Your next shift is ${fmtDate(nextShift.dateStart, { year: false })} (${nextShift.timeSlot}) at ${nextShift.location}. ${proMatchedPosts.length} open shifts match your profile.`
                : `${proMatchedPosts.length} open shifts match your profile across ${user.city} and nearby facilities.`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isBoth && (
            <div className="inline-flex rounded-lg border border-teal-900/15 bg-white p-0.5">
              <button
                onClick={() => setMode('work')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors',
                  !isHiring ? 'bg-[#062e28] text-white' : 'text-slate-600 hover:text-ink-950',
                )}
              >
                Professional view
              </button>
              <button
                onClick={() => setMode('hire')}
                className={cn(
                  'rounded-md px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap transition-colors',
                  isHiring ? 'bg-[#062e28] text-white' : 'text-slate-600 hover:text-ink-950',
                )}
              >
                Hirer view
              </button>
            </div>
          )}

          {isHiring ? (
            <Button
              size="md"
              className="bg-[#062e28] hover:bg-[#0b3b34] text-white whitespace-nowrap"
              onClick={() => setPostOpen(true)}
              icon={<Plus className="h-4 w-4" />}
            >
              Post a new shift
            </Button>
          ) : (
            <Button
              size="md"
              className="bg-[#062e28] hover:bg-[#0b3b34] text-white whitespace-nowrap"
              onClick={() => setView('discover')}
            >
              Browse all shifts
            </Button>
          )}
        </div>
      </header>

      {/* Section 1: What you should know today */}
      <section aria-labelledby="today-heading">
        <h2 id="today-heading" className="mb-3 text-[16px] font-bold tracking-tight text-ink-950">
          What you should know today
        </h2>
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {isHiring ? (
            <>
              <AdvisoryCard
                label="Action needed"
                labelTone="text-rose-700"
                body={unstaffedPost
                  ? `Your "${unstaffedPost.title}" shift has no applicants yet. A clearer ward description or higher rate helps it fill faster.`
                  : incomingRequests.length
                    ? `${incomingRequests.length} locum applicant${incomingRequests.length === 1 ? ' is' : 's are'} waiting for your confirmation.`
                    : 'All your open shifts currently have active candidate coverage.'}
                actionLabel={unstaffedPost ? 'Post or adjust shift' : 'Review applicants'}
                onAction={() => (unstaffedPost ? setPostOpen(true) : setView('bookings'))}
              />
              <AdvisoryCard
                label="Payment waiting"
                labelTone="text-amber-700"
                body={needsConfirmation.length
                  ? `${needsConfirmation.length} completed shift (${zar(needsConfirmation.reduce((s, b) => s + b.escrowCents, 0))}) is awaiting your approval before escrow release.`
                  : 'No timesheets waiting on approval right now. Confirmed bookings remain protected in escrow.'}
                actionLabel="Review the timesheet"
                onAction={() => {
                  if (needsConfirmation[0]) setFocusBooking(needsConfirmation[0].id);
                  setView('bookings');
                }}
              />
              <AdvisoryCard
                label="Compliance"
                labelTone="text-sky-700"
                body={firstAlert
                  ? `${firstAlert.name}’s ${firstAlert.certName} expires on ${firstAlert.expiresAt} (${Math.max(0, firstAlert.daysLeft)} days away). Verify renewal before future shifts.`
                  : 'All active locum registrations and indemnity certificates are currently valid.'}
                actionLabel="See registrations"
                onAction={() => setView('hub')}
              />
              <AdvisoryCard
                label="Privacy & POPIA"
                labelTone="text-emerald-700"
                body="Keep patient names and clinical records out of shift chat and notes. Masked phone relay protects facility and clinician contact details."
                actionLabel="Read clinical guidelines"
                onAction={() => setView('hub')}
              />
            </>
          ) : (
            <>
              <AdvisoryCard
                label="Action needed"
                labelTone="text-rose-700"
                body={firstAlert
                  ? `Your ${firstAlert.certName} expires on ${firstAlert.expiresAt} (${Math.max(0, firstAlert.daysLeft)} days left). Upload your renewal PDF so facilities can keep booking you.`
                  : 'All uploaded HPCSA/SANC credentials and indemnity certificates are verified and active.'}
                actionLabel="Upload renewal"
                onAction={() => setView('profile')}
              />
              <AdvisoryCard
                label="Next shift"
                labelTone="text-emerald-700"
                body={nextShift
                  ? `${fmtDate(nextShift.dateStart, { year: false })}, ${nextShift.timeSlot} — ${nextShift.roleTitle} at ${nextShift.location}. Review the Pre-Shift Pack before arrival.`
                  : 'No confirmed shift in the next few days. Browse matched shifts below to lock in your week.'}
                actionLabel="View shift details"
                onAction={() => {
                  if (nextShift) setFocusBooking(nextShift.id);
                  setView('bookings');
                }}
              />
              <AdvisoryCard
                label="Payments"
                labelTone="text-amber-700"
                body={wallet?.escrowPendingCents
                  ? `${zar(wallet.escrowPendingCents)} is held in escrow awaiting facility approval or standard 5-day release.`
                  : `Available balance is ${zar(wallet?.balanceCents || 0)}. Completed shifts clear automatically or via instant EFT.`}
                actionLabel="See earnings"
                onAction={() => setView('wallet')}
              />
              <AdvisoryCard
                label="Good to know"
                labelTone="text-sky-700"
                body="Clock in and out with GPS verification from your schedule page so your timesheet and tax invoice generate automatically."
                actionLabel="View my schedule"
                onAction={() => setView('bookings')}
              />
            </>
          )}
        </div>
      </section>

      {/* Section 2: 4-Column Tabular KPI Strip */}
      <section className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {isHiring ? (
          <>
            <KpiBox label="Open shifts" value={String(hirerOpenPosts.length)} sub={unstaffedPost ? '1 needs applicants' : 'All covered'} />
            <KpiBox label="Applicants to review" value={String(incomingRequests.length)} sub={incomingRequests.length ? 'Awaiting confirmation' : 'Queue clear'} />
            <KpiBox label="Confirmed bookings" value={String(mine.filter((b) => ['accepted', 'in_progress', 'completed_by_pro'].includes(b.status)).length)} sub={`${mine.length} total bookings`} />
            <KpiBox label="Held in escrow" value={zar(wallet?.escrowHeldCents || 0)} sub={`Available wallet: ${zar(wallet?.balanceCents || 0)}`} />
          </>
        ) : (
          <>
            <KpiBox
              label="Earned this month"
              value={<NumberTicker value={currentMonthEarnings / 100} format={(n) => zar(Math.round(n) * 100)} />}
              sub={`From ${proCompleted.length} completed shift${proCompleted.length === 1 ? '' : 's'}`}
            />
            <KpiBox label="Awaiting approval" value={zar(wallet?.escrowPendingCents || 0)} sub="Held safely in escrow" />
            <KpiBox label="Confirmed shifts" value={String(proConfirmed.length)} sub={nextShift ? `Next: ${fmtDate(nextShift.dateStart, { year: false })}` : 'Open calendar'} />
            <KpiBox label="Your rating" value={(me?.freelancer?.rating || 5.0).toFixed(1)} sub={`From ${me?.freelancer?.reviewsCount || 0} facility reviews`} />
          </>
        )}
      </section>

      {/* Section 3: Primary Domain Workspace */}
      {isHiring ? (
        <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
          {/* Hirer Left: Your shifts high-density table */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Your shifts</h2>
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#f2f7f5] p-1">
                {([
                  ['all', `All`],
                  ['attention', `Needs attention`],
                  ['open', `Open`],
                  ['filled', `Filled`],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setShiftFilter(key)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap transition-colors',
                      shiftFilter === key ? 'bg-[#062e28] text-white' : 'text-slate-600 hover:text-ink-950',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {hirerShiftRows.length === 0 ? (
              <EmptyState
                icon={<Stethoscope className="h-5 w-5" />}
                title="No shifts in this view"
                body="Post a new shift or switch filter tabs to view active bookings."
                action={<Button size="sm" onClick={() => setPostOpen(true)}>Post a shift</Button>}
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px]">
                  <thead>
                    <tr className="border-b border-teal-900/10 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                      <th className="pb-2.5 pr-3">Role & Ward</th>
                      <th className="pb-2.5 pr-3">When</th>
                      <th className="pb-2.5 pr-3 text-right">Day Rate</th>
                      <th className="pb-2.5 pr-3 text-right">Applicants</th>
                      <th className="pb-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-teal-900/8">
                    {hirerShiftRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => {
                          if (row.kind === 'booking') setFocusBooking(row.id);
                          setView(row.kind === 'booking' ? 'bookings' : 'discover');
                        }}
                        className="cursor-pointer transition-colors hover:bg-[#f5faf7]"
                      >
                        <td className="py-3 pr-3">
                          <div className="font-semibold text-ink-950">{row.role}</div>
                          <div className="text-[11px] text-slate-500">{row.ward}</div>
                        </td>
                        <td className="py-3 pr-3 font-mono text-[11px] tabular-nums text-slate-700">
                          <div>{row.whenDate}</div>
                          <div className="text-slate-400">{row.whenTime}</div>
                        </td>
                        <td className="py-3 pr-3 text-right font-mono font-bold tabular-nums text-ink-950">
                          {zarShort(row.rateCents)}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-700">
                          {row.applicants}
                        </td>
                        <td className="py-3 text-right text-[11px] font-semibold">
                          <span className={cn(
                            row.status === 'attention' ? 'text-rose-700' : row.status === 'filled' ? 'text-emerald-700' : 'text-sky-700',
                          )}>
                            {row.statusLabel}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Hirer Right: Applicants to review */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Applicants to review</h2>
              <button onClick={() => setView('bookings')} className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:underline">
                View all <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {incomingRequests.length === 0 ? (
              <EmptyState
                icon={<Check className="h-5 w-5" />}
                title="No pending applicants"
                body="When a clinician requests an open shift, they will appear here with verification status and distance."
              />
            ) : (
              <div className="space-y-3">
                {incomingRequests.slice(0, 5).map((b) => (
                  <div key={b.id} className="rounded-xl border border-teal-900/10 bg-[#fafdfb] p-3.5">
                    <div className="flex items-start gap-3">
                      <Avatar name={b.counterpart?.name || 'Clinician'} src={b.counterpart?.avatarUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-bold text-ink-950">{b.counterpart?.name || 'Clinician'}</span>
                          <span className="font-mono text-[12px] font-bold tabular-nums text-ink-950">{zar(b.totalCents)}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-600">
                          {b.roleTitle} · {fmtDate(b.dateStart, { year: false })}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span className={b.counterpart?.verified ? 'font-medium text-emerald-700' : 'text-slate-500'}>
                            {b.counterpart?.verified ? 'Verified register' : 'Pending check'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{(b.counterpart?.rating || 4.8).toFixed(1)} rating</span>
                          {b.distanceKm != null && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{b.distanceKm} km away</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-[1fr_auto] gap-2">
                      <Button
                        size="xs"
                        className="bg-[#062e28] text-white hover:bg-[#0b3b34]"
                        loading={busyId === b.id}
                        onClick={() => act(b, 'hirer-accept', 'Applicant accepted and escrow funded.')}
                      >
                        Accept
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        icon={<MessageSquare className="h-3 w-3" />}
                        onClick={() => { setFocusBooking(b.id); setView('bookings'); }}
                      >
                        Message
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Professional Top Match Grid */
        <section>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Shifts matched to you</h2>
            <span className="text-[12px] text-slate-500">
              Based on your {me?.freelancer?.specialty || me?.freelancer?.profession || 'clinical'} experience and preferred area
            </span>
          </div>
          {proMatchedPosts.length === 0 ? (
            <div className="rounded-2xl border border-teal-900/10 bg-white p-6">
              <EmptyState
                icon={<Stethoscope className="h-5 w-5" />}
                title="No open shifts right now"
                body="Widen your search radius or check back shortly for new facility postings."
                action={<Button size="sm" onClick={() => setView('discover')}>Explore all shifts</Button>}
              />
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {proMatchedPosts.map((p, idx) => (
                <article key={p.id} className="flex flex-col justify-between rounded-2xl border border-teal-900/10 bg-white p-4">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-[14px] font-bold text-ink-950">{p.title}</h3>
                        <p className="mt-0.5 text-[12px] text-slate-500">{p.practiceName || p.city}</p>
                      </div>
                      <span className={cn(
                        'shrink-0 text-[11px] font-semibold',
                        idx === 0 ? 'text-rose-700' : 'text-sky-700',
                      )}>
                        {idx === 0 ? 'Urgent' : 'Open'}
                      </span>
                    </div>
                    <div className="mt-2.5 space-y-0.5 text-[12px] text-slate-600 tabular-nums">
                      <div>{fmtRange(p.dateStart, p.dateEnd)} · {p.timeSlot}</div>
                      <div>{p.city} {p.specialty ? `· ${p.specialty}` : ''}</div>
                    </div>
                    <div className="mt-3 flex items-baseline gap-1.5">
                      <span className="font-mono text-[18px] font-extrabold tabular-nums text-ink-950">{zarShort(p.rateCents)}</span>
                      <span className="text-[11px] text-slate-500">day rate, held in escrow</span>
                    </div>
                    <div className="mt-3 rounded-xl bg-[#eef7f4] px-3 py-2 text-[11px] leading-snug text-ink-800">
                      {p.notes || `Matches your ${p.profession} profile and ${p.city} availability.`}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    className="mt-3.5 w-full bg-[#062e28] text-white hover:bg-[#0b3b34]"
                    loading={busyId === p.id}
                    onClick={async () => {
                      setBusyId(p.id);
                      try {
                        await api.requestPost(p.id);
                        toast('Shift request sent — the facility will confirm.', 'success');
                        await refresh();
                        await load();
                      } catch (err: any) {
                        toast(err?.message || 'Could not request this shift.', 'error');
                      } finally {
                        setBusyId(null);
                      }
                    }}
                  >
                    Apply for this shift
                  </Button>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Section 4: Lower 2-Column Domain Insights */}
      {isHiring ? (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Escrow Protection Steps */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <h2 className="text-[16px] font-bold tracking-tight text-ink-950">How your payments are protected</h2>
            <p className="mt-1 text-[12px] leading-relaxed text-slate-600">
              When you confirm a professional, the day rate is held in escrow and released only after you approve their completed shift.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl bg-[#e7f5ee] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">Step 1</div>
                <div className="mt-1 text-[13px] font-bold text-ink-950">Funded</div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">You confirm a shift and escrow is held.</p>
              </div>
              <div className="rounded-xl bg-[#f3f6f4] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Step 2</div>
                <div className="mt-1 text-[13px] font-bold text-ink-950">Shift worked</div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">Clinician clocks in/out with GPS.</p>
              </div>
              <div className="rounded-xl bg-[#fbf3df] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">Step 3</div>
                <div className="mt-1 text-[13px] font-bold text-ink-950">You approve</div>
                <p className="mt-1 text-[11px] leading-snug text-amber-950">
                  {needsConfirmation.length ? `${zar(needsConfirmation[0].escrowCents)} waiting approval.` : 'Review timesheet & invoice.'}
                </p>
              </div>
              <div className="rounded-xl bg-[#f3f6f4] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Step 4</div>
                <div className="mt-1 text-[13px] font-bold text-ink-950">Released</div>
                <p className="mt-1 text-[11px] leading-snug text-slate-600">Payout settles to the clinician.</p>
              </div>
            </div>
          </section>

          {/* Registrations of your team */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Registrations of your team</h2>
              <button onClick={() => setView('hub')} className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:underline">
                Compliance radar <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="divide-y divide-teal-900/8">
              {(hub?.expiryAlerts || []).slice(0, 2).map((a, idx) => (
                <div key={`${a.userId}-${idx}`} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-ink-950">{a.name}</div>
                    <div className="text-[11px] text-slate-500">{a.certName} · expires {a.expiresAt}</div>
                  </div>
                  <span className="shrink-0 text-[11px] font-semibold text-amber-700 tabular-nums">
                    {Math.max(0, a.daysLeft)} days left
                  </span>
                </div>
              ))}
              {mine
                .filter((b) => b.hirerId === user.id && b.counterpart)
                .slice(0, 3)
                .map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-ink-950">{b.counterpart?.name}</div>
                      <div className="text-[11px] text-slate-500">{b.counterpart?.profession || b.roleTitle} · HPCSA/SANC</div>
                    </div>
                    <span className={cn('shrink-0 text-[11px] font-semibold', b.counterpart?.verified ? 'text-emerald-700' : 'text-amber-700')}>
                      {b.counterpart?.verified ? 'Valid' : 'Pending'}
                    </span>
                  </div>
                ))}
            </div>
          </section>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Professional Left: Upcoming shifts + quick 7-day availability */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Your upcoming shifts</h2>
              <button onClick={() => setView('bookings')} className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:underline">
                Full schedule <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {proUpcoming.length === 0 ? (
              <p className="rounded-xl bg-[#f5faf7] p-4 text-[12px] text-slate-600">
                No upcoming bookings yet. Request one of your matched shifts above to reserve a slot.
              </p>
            ) : (
              <div className="divide-y divide-teal-900/8">
                {proUpcoming.slice(0, 4).map((b) => {
                  const dt = new Date(`${b.dateStart}T12:00:00`);
                  return (
                    <button
                      key={b.id}
                      onClick={() => { setFocusBooking(b.id); setView('bookings'); }}
                      className="flex w-full items-center gap-3.5 py-3 text-left transition-colors hover:bg-[#f7fbf9]"
                    >
                      <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-xl bg-[#e7f4ef] text-ink-950">
                        <span className="text-[9px] font-bold uppercase text-teal-800">{dt.toLocaleDateString('en-ZA', { weekday: 'short' })}</span>
                        <span className="font-mono text-[14px] font-extrabold leading-none tabular-nums">{dt.getDate()}</span>
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-bold text-ink-950">{b.roleTitle}</div>
                        <div className="truncate text-[11px] text-slate-500">{b.location} · {b.timeSlot}</div>
                      </div>
                      <span className={cn(
                        'shrink-0 text-[11px] font-semibold',
                        ['accepted', 'in_progress'].includes(b.status) ? 'text-emerald-700' : 'text-amber-700',
                      )}>
                        {['accepted', 'in_progress'].includes(b.status) ? 'Confirmed' : 'Awaiting reply'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            <div className="mt-4 border-t border-teal-900/8 pt-3.5">
              <div className="mb-2 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-ink-900">Your 7-day availability</span>
                <button onClick={() => setView('profile')} className="font-semibold text-teal-700 hover:underline">Manage calendar</button>
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {week.map((d) => {
                  const dt = new Date(`${d.iso}T12:00:00`);
                  return (
                    <button
                      key={d.iso}
                      onClick={() => toggleDay(d.iso)}
                      className={cn(
                        'flex flex-col items-center rounded-lg border py-1.5 text-[11px] transition-colors',
                        d.on ? 'border-teal-700 bg-[#e7f5ee] font-bold text-ink-950' : 'border-teal-900/10 bg-white text-slate-400 hover:border-teal-900/25',
                      )}
                    >
                      <span className="text-[9px] uppercase">{dt.toLocaleDateString('en-ZA', { weekday: 'short' }).slice(0, 2)}</span>
                      <span className="font-mono tabular-nums">{dt.getDate()}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Professional Right: Earnings chart */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Earnings overview</h2>
              <button onClick={() => setView('wallet')} className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:underline">
                Invoices & payouts <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="rounded-xl bg-[#f7fbf9] p-3">
              <EarningsChart data={chart} height={150} format={(n) => zar(n * 100)} />
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              Freelance earnings are not taxed at source. Download your automated tax invoices and payroll records from Earnings for SARS provisional tax returns.
            </p>
          </section>
        </div>
      )}

      {/* Section 5: Bottom Domain Compliance / Onboarding */}
      {isHiring ? (
        <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">
                Finish setting up {me?.hirer?.practiceName || 'your facility'} · {hirerDoneCount} of {hirerTasks.length} done
              </h2>
            </div>
            <Button
              size="xs"
              variant="outline"
              icon={<UserPlus className="h-3.5 w-3.5" />}
              onClick={() => setProvisionOpen(true)}
            >
              Provision user via WorkOS
            </Button>
          </div>
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-teal-900/10">
            <div className="h-full rounded-full bg-[#062e28] transition-all" style={{ width: `${Math.round((hirerDoneCount / hirerTasks.length) * 100)}%` }} />
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {hirerTasks.map((t) => (
              <button
                key={t.key}
                onClick={t.action}
                className={cn(
                  'rounded-xl border p-3.5 text-left transition-colors',
                  t.done ? 'border-emerald-200 bg-[#eff8f3]' : 'border-amber-200/80 bg-[#fdf8ea] hover:border-amber-300',
                )}
              >
                <div className={cn('text-[10px] font-bold uppercase tracking-wider', t.done ? 'text-emerald-800' : 'text-amber-800')}>
                  {t.done ? 'Done' : 'To do'}
                </div>
                <div className="mt-1 text-[13px] font-bold text-ink-950">{t.title}</div>
                <p className="mt-0.5 text-[11px] leading-snug text-slate-600">{t.sub}</p>
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          {/* Your documents */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <div className="mb-1 flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold tracking-tight text-ink-950">Your documents</h2>
              <button onClick={() => setView('profile')} className="inline-flex items-center gap-1 text-[12px] font-semibold text-teal-700 hover:underline">
                Manage wallet <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="mb-3 text-[12px] text-slate-500">
              Facilities can only confirm you while your registration and indemnity cover are valid.
            </p>
            <div className="divide-y divide-teal-900/8">
              {(me?.freelancer?.certifications || []).map((c, idx) => {
                const daysLeft = c.expiresAt ? Math.ceil((new Date(`${c.expiresAt}T12:00:00`).getTime() - Date.now()) / 86400000) : null;
                const expiring = daysLeft !== null && daysLeft <= 60;
                return (
                  <button
                    key={`${c.name}-${idx}`}
                    onClick={() => setView('profile')}
                    className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition hover:bg-[#f7fbf9]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-semibold text-ink-950">{c.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.issuer || 'Verified issuer'} {c.expiresAt ? `· valid to ${c.expiresAt}` : ''}
                      </div>
                    </div>
                    <span className={cn('shrink-0 text-[11px] font-semibold tabular-nums', expiring ? 'text-amber-700' : 'text-emerald-700')}>
                      {expiring ? `${Math.max(0, daysLeft || 0)} days left` : c.verified ? 'Verified' : 'Uploaded'}
                    </span>
                  </button>
                );
              })}
              <button
                onClick={() => setView('profile')}
                className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition hover:bg-[#f7fbf9]"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-ink-950">ID & KYC Verification</div>
                  <div className="text-[11px] text-slate-500">Checked by MediGig onboarding</div>
                </div>
                <span className={cn('shrink-0 text-[11px] font-semibold', user.verified ? 'text-emerald-700' : 'text-amber-700')}>
                  {user.verified ? 'Verified' : 'Pending'}
                </span>
              </button>
            </div>
          </section>

          {/* Strengthen your profile */}
          <section className="rounded-2xl border border-teal-900/10 bg-white p-5">
            <h2 className="text-[16px] font-bold tracking-tight text-ink-950">
              Strengthen your profile · {proDoneCount} of {proTasks.length} done
            </h2>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-teal-900/10">
              <div className="h-full rounded-full bg-[#062e28] transition-all" style={{ width: `${Math.round((proDoneCount / proTasks.length) * 100)}%` }} />
            </div>
            <div className="mt-4 space-y-2.5">
              {proTasks.filter((t) => !t.done).slice(0, 3).map((t) => (
                <button
                  key={t.key}
                  onClick={() => setView('profile')}
                  className="w-full rounded-xl border border-amber-200/80 bg-[#fdf8ea] p-3 text-left transition hover:border-amber-300"
                >
                  <div className="text-[10px] font-bold uppercase tracking-wider text-amber-800">To do</div>
                  <div className="mt-0.5 text-[13px] font-bold text-ink-950">{t.title}</div>
                  <p className="mt-0.5 text-[11px] text-slate-600">{t.sub}</p>
                </button>
              ))}
              {proDoneCount === proTasks.length && (
                <div className="rounded-xl border border-emerald-200 bg-[#eff8f3] p-3.5 text-[12px] font-semibold text-emerald-800">
                  Your clinician profile is 100% complete and ready for top hospital matches.
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <PostShiftModal open={postOpen} onClose={() => setPostOpen(false)} onCreated={() => { setPostOpen(false); load(); }} />

      {/* Provision User / Second Approver Modal backed by WorkOS API */}
      <Modal
        open={provisionOpen}
        onClose={() => setProvisionOpen(false)}
        title="Provision facility or clinician account"
        subtitle="Creates the user account in WorkOS User Management API and assigns facility access."
      >
        <form onSubmit={submitProvision} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Full name">
              <Input
                placeholder="Dr. Sibongile Dube"
                value={provForm.name}
                onChange={(e) => setProvForm((f) => ({ ...f, name: e.target.value }))}
                required
              />
            </Field>
            <Field label="Account role">
              <Select
                value={provForm.role}
                onChange={(e) => setProvForm((f) => ({ ...f, role: e.target.value as Role }))}
              >
                <option value="hirer">Facility Approver / Hirer</option>
                <option value="freelancer">Medical Professional</option>
                <option value="both">Both (Approver & Clinician)</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Work email">
              <Input
                type="email"
                placeholder="approver@clinic.co.za"
                value={provForm.email}
                onChange={(e) => setProvForm((f) => ({ ...f, email: e.target.value }))}
                required
              />
            </Field>
            <Field label="Temporary password" hint="Min 8 characters">
              <Input
                type="password"
                placeholder="••••••••"
                value={provForm.password}
                onChange={(e) => setProvForm((f) => ({ ...f, password: e.target.value }))}
                required
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="City">
              <Select value={provForm.city} onChange={(e) => setProvForm((f) => ({ ...f, city: e.target.value }))}>
                {CITIES.map((c) => <option key={c}>{c}</option>)}
              </Select>
            </Field>
            {provForm.role === 'hirer' ? (
              <Field label="Facility name">
                <Input
                  placeholder={me?.hirer?.practiceName || 'Netcare Management'}
                  value={provForm.practiceName}
                  onChange={(e) => setProvForm((f) => ({ ...f, practiceName: e.target.value }))}
                />
              </Field>
            ) : (
              <Field label="Clinical profession">
                <Select value={provForm.profession} onChange={(e) => setProvForm((f) => ({ ...f, profession: e.target.value }))}>
                  {PROFESSIONS.map((p) => <option key={p}>{p}</option>)}
                </Select>
              </Field>
            )}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setProvisionOpen(false)}>Cancel</Button>
            <Button type="submit" loading={provBusy} icon={<UserPlus className="h-3.5 w-3.5" />}>
              Create WorkOS account
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function AdvisoryCard({
  label,
  labelTone,
  body,
  actionLabel,
  onAction,
}: {
  label: string;
  labelTone: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="flex flex-col justify-between rounded-2xl border border-teal-900/10 bg-white p-4">
      <div>
        <div className={cn('text-[10px] font-bold uppercase tracking-[0.1em]', labelTone)}>
          {label}
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-slate-600">
          {body}
        </p>
      </div>
      <div className="mt-3 pt-1">
        <button
          onClick={onAction}
          className="text-[12px] font-semibold text-ink-950 underline underline-offset-4 transition hover:text-teal-700"
        >
          {actionLabel}
        </button>
      </div>
    </div>
  );
}

function KpiBox({
  label,
  value,
  sub,
}: {
  label: string;
  value: React.ReactNode;
  sub: string;
}) {
  return (
    <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
      <div className="text-[12px] font-medium text-slate-500">{label}</div>
      <div className="mt-1.5 font-mono text-[24px] font-extrabold leading-none tracking-tight tabular-nums text-ink-950 sm:text-[26px]">
        {value}
      </div>
      <div className="mt-2 text-[11px] text-slate-500">{sub}</div>
    </div>
  );
}
