import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle, ArrowUpRight, BadgeCheck, CalendarDays, Check, CheckCircle2, Clock3,
  Coffee, Copy, FileSearch, FileText, Landmark, LocateFixed, MapPin, MessageSquare, Phone, Play,
  Plane, Printer, RefreshCw, Send, ShieldAlert, ShieldCheck, Star, Timer, X, Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/context';
import { cn, fmtDate, fmtRange, fmtTime, parseRand, relativeTime, statusMeta, zar } from '../lib/utils';
import type { Booking } from '../lib/types';
import { Avatar, Badge, Button, EmptyState, Input, Modal, Progress, Segmented, Select, Stars, Textarea } from './ui';
import { PdfViewerModal } from './PdfViewer';

type Tab = 'active' | 'past' | 'all';
const ACTIVE = ['requested', 'pending_response', 'accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'disputed'];
const PAST = ['released', 'closed', 'declined', 'cancelled'];

function formatElapsed(startIso?: string, checkOutIso?: string) {
  if (!startIso) return '00:00:00';
  const start = new Date(startIso).getTime();
  const end = checkOutIso ? new Date(checkOutIso).getTime() : Date.now();
  const secs = Math.max(0, Math.floor((end - start) / 1000));
  const h = String(Math.floor(secs / 3600)).padStart(2, '0');
  const m = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
  const s = String(secs % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function BookingsView() {
  const { me, refresh, toast, focusBooking, setFocusBooking } = useApp();
  const user = me?.user;
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('active');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ratingFor, setRatingFor] = useState<{ booking: Booking; side: 'hirer' | 'pro' } | null>(null);
  const [stars, setStars] = useState(5);
  const [review, setReview] = useState('');
  const [packBooking, setPackBooking] = useState<Booking | null>(null);
  const [invoiceBooking, setInvoiceBooking] = useState<Booking | null>(null);
  const [swapCandidates, setSwapCandidates] = useState<{ userId: string; name: string; profession: string; city: string }[]>([]);

  const load = useCallback(async () => {
    try {
      const [res, hubRes] = await Promise.all([api.bookings(), api.hub().catch(() => null)]);
      setBookings(res.bookings);
      if (hubRes?.swapCandidates) setSwapCandidates(hubRes.swapCandidates);
      return res.bookings;
    } catch (err: any) {
      toast(err?.message || 'Could not load bookings.', 'error');
      return [];
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!focusBooking) return;
    setDetailId(focusBooking);
    setFocusBooking(null);
  }, [focusBooking, setFocusBooking]);

  const detail = bookings.find((b) => b.id === detailId) || null;
  const livePackBooking = packBooking ? (bookings.find((b) => b.id === packBooking.id) || packBooking) : null;

  const act = async (b: Booking, action: string, label: string, body: Record<string, any> = {}) => {
    setBusy(b.id);
    try {
      await api.bookingAction(b.id, action, body);
      toast(label, 'success');
      const next = await load();
      await refresh();
      if (detailId && next.every((x) => x.id !== detailId)) setDetailId(null);
    } catch (err: any) {
      toast(err?.message || 'That action could not be completed.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const gpsCheckIn = (b: Booking) => {
    setBusy(b.id);
    const submit = (coords?: { lat: number; lng: number }) => {
      act(b, 'check-in', 'GPS check-in verified — shift timer running.', coords || {});
    };
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => submit({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
        () => submit(),
        { timeout: 3500 },
      );
    } else {
      submit();
    }
  };

  const copyShiftDetails = (b: Booking) => {
    const text = `Shift: ${b.roleTitle}\nRef: ${b.ref}\nDates: ${fmtRange(b.dateStart, b.dateEnd)}\nTime: ${b.timeSlot}\nLocation: ${b.location}\nCity: ${b.city}`;
    const fallbackCopy = (str: string) => {
      const el = document.createElement('textarea');
      el.value = str;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      toast('Shift details copied to clipboard.', 'success');
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => {
        toast('Shift details copied to clipboard.', 'success');
      }).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  };

  const list = useMemo(() => {
    const mine = bookings.filter((b) => !user?.id || b.hirerId === user.id || b.freelancerId === user.id);
    if (tab === 'active') return mine.filter((b) => ACTIVE.includes(b.status));
    if (tab === 'past') return mine.filter((b) => PAST.includes(b.status));
    return mine;
  }, [bookings, tab, user?.id]);

  const counts = useMemo(() => {
    const mine = bookings.filter((b) => !user?.id || b.hirerId === user.id || b.freelancerId === user.id);
    return {
      active: mine.filter((b) => ACTIVE.includes(b.status)).length,
      past: mine.filter((b) => PAST.includes(b.status)).length,
      all: mine.length,
    };
  }, [bookings, user?.id]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-700/70">Bookings & Shift Operations</div>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-950 sm:text-3xl">Every shift, tracked.</h1>
          <p className="mt-1 max-w-xl text-[12px] text-slate-600">Pre-shift packs, GPS check-in, break timers, swaps, travel claims, masked chat, and escrow payouts live here.</p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'active', label: `Active (${counts.active})` },
            { value: 'past', label: `Past (${counts.past})` },
            { value: 'all', label: `All (${counts.all})` },
          ]}
        />
      </div>

      {loading ? (
        <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="shimmer h-28 rounded-2xl" />)}</div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={<CalendarDays className="h-5 w-5" />}
          title={tab === 'active' ? 'No active bookings' : 'Nothing here yet'}
          body={tab === 'active' ? 'Book a professional or request an open shift — confirmed bookings appear here with their escrow status.' : 'Completed, declined and cancelled bookings are archived here.'}
        />
      ) : (
        <div className="space-y-3">
          {list.map((b) => {
            const isHirer = b.hirerId === user?.id;
            const meta = statusMeta[b.status] || statusMeta.requested;
            const other = b.counterpart;
            const waitingOnYou =
              (isHirer && b.status === 'requested') ||
              (!isHirer && b.status === 'pending_response') ||
              (isHirer && b.status === 'completed_by_pro');
            const tt = b.timeTracking;
            const clockedIn = !!tt?.checkInAt && !tt?.checkOutAt;
            return (
              <motion.div key={b.id} layout initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className={cn('card overflow-hidden', waitingOnYou && 'border-amber-200/80 ring-1 ring-amber-200/40')}>
                <div className="p-4">
                  <div className="flex flex-wrap items-start gap-3">
                    <Avatar name={other?.name || 'MediGig'} src={other?.avatarUrl} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-bold text-ink-950">{b.roleTitle}</span>
                        <Badge tone={meta.tone.includes('amber') ? 'amber' : meta.tone.includes('emerald') ? 'emerald' : meta.tone.includes('violet') ? 'violet' : meta.tone.includes('sky') ? 'sky' : meta.tone.includes('indigo') ? 'sky' : meta.tone.includes('rose') ? 'rose' : 'teal'}>
                          <span className={cn('h-1.5 w-1.5 rounded-full', meta.dot)} /> {meta.label}
                        </Badge>
                        {waitingOnYou && <Badge tone="amber">Action needed</Badge>}
                        {!!b.conflicts?.length && (
                          <Badge tone="rose"><AlertTriangle className="h-3 w-3" /> Conflict: {b.conflicts[0]}</Badge>
                        )}
                        {clockedIn && <Badge tone="emerald"><LocateFixed className="h-3 w-3" /> Clocked in</Badge>}
                        {b.swapRequest?.status === 'pending' && <Badge tone="violet"><RefreshCw className="h-3 w-3" /> Swap pending</Badge>}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {isHirer ? `You hired ${other?.name}` : `${other?.name} hired you`} · {b.ref}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                        <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" />{fmtRange(b.dateStart, b.dateEnd)}</span>
                        <span className="inline-flex items-center gap-1"><Clock3 className="h-3 w-3" />{b.timeSlot}</span>
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3 w-3" />{b.distanceKm} km · {b.city}</span>
                        <span className="inline-flex items-center gap-1"><ShieldCheck className="h-3 w-3" />{b.escrowCents ? `${zar(b.escrowCents)} in escrow` : 'No escrow held'}</span>
                        {b.preShiftPack?.acknowledgedAt && <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3 w-3" /> Pack signed</span>}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[15px] font-extrabold text-ink-950">{zar(b.totalCents)}</div>
                      <div className="text-[9px] text-slate-400">{b.days} day{b.days > 1 ? 's' : ''} · incl. {zar(b.serviceFeeCents)} fee</div>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-teal-900/6 pt-3">
                    <Button size="xs" variant="outline" onClick={() => setDetailId(b.id)} icon={<ArrowUpRight className="h-3 w-3" />}>Operations & Details</Button>
                    <Button size="xs" variant="ghost" onClick={() => setPackBooking(b)} icon={<FileSearch className="h-3 w-3" />}>
                      {b.preShiftPack?.acknowledgedAt ? 'Pre-shift PDF' : 'Read & Sign Pack'}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => copyShiftDetails(b)} icon={<Copy className="h-3 w-3" />}>Copy</Button>

                    {isHirer && b.status === 'requested' && (
                      <>
                        <Button size="xs" variant="brand" loading={busy === b.id} onClick={() => act(b, 'hirer-accept', 'Shift approved — escrow funded.')} icon={<Check className="h-3 w-3" />}>Approve & fund escrow</Button>
                        <Button size="xs" variant="ghost" disabled={busy === b.id} onClick={() => act(b, 'hirer-decline', 'Request declined.')}>Decline</Button>
                      </>
                    )}

                    {!isHirer && b.status === 'pending_response' && (
                      <>
                        <Button size="xs" variant="brand" loading={busy === b.id} onClick={() => act(b, 'accept', 'Booking accepted — address unlocked.')} icon={<Check className="h-3 w-3" />}>Accept</Button>
                        <Button size="xs" variant="ghost" disabled={busy === b.id} onClick={() => act(b, 'decline', 'Booking declined.')}>Decline</Button>
                      </>
                    )}

                    {!isHirer && b.status === 'accepted' && !tt?.checkInAt && (
                      <Button size="xs" variant="soft" loading={busy === b.id} onClick={() => gpsCheckIn(b)} icon={<LocateFixed className="h-3 w-3" />}>GPS Check-in</Button>
                    )}

                    {isHirer && b.status === 'accepted' && (
                      <Button size="xs" variant="soft" disabled={busy === b.id} onClick={() => act(b, 'start', 'Shift started.')} icon={<Play className="h-3 w-3" />}>Start shift</Button>
                    )}

                    {!isHirer && ['accepted', 'in_progress'].includes(b.status) && (
                      <Button size="xs" variant="brand" loading={busy === b.id} onClick={() => act(b, tt?.checkInAt && !tt?.checkOutAt ? 'check-out' : 'complete', 'Marked complete — waiting on hirer confirmation.')} icon={<CheckCircle2 className="h-3 w-3" />}>
                        {tt?.checkInAt && !tt?.checkOutAt ? 'GPS Clock-out' : 'Mark complete'}
                      </Button>
                    )}

                    {isHirer && b.status === 'completed_by_pro' && (
                      <Button size="xs" variant="amber" loading={busy === b.id} onClick={() => act(b, 'confirm', 'Confirmed — release scheduled in 5 business days.')} icon={<Timer className="h-3 w-3" />}>Confirm completion</Button>
                    )}

                    {b.status === 'pending_release' && (
                      <>
                        <Badge tone="violet"><Timer className="h-3 w-3" /> Release {b.releaseAt ? fmtDate(b.releaseAt) : 'in 5 days'}</Badge>
                        {!isHirer && (
                          <Button size="xs" variant="brand" loading={busy === b.id} onClick={() => act(b, 'fast-payout', 'Fast payout settled immediately to your wallet.')} icon={<Zap className="h-3 w-3" />}>Fast payout (1.5% fee)</Button>
                        )}
                        <Button size="xs" variant="soft" loading={busy === b.id} onClick={() => act(b, 'release', 'Escrow released to the professional.')} icon={<Check className="h-3 w-3" />}>Release now</Button>
                        {isHirer && <Button size="xs" variant="ghost" disabled={busy === b.id} onClick={() => act(b, 'dispute', 'Dispute opened — release paused.')} icon={<ShieldAlert className="h-3 w-3" />}>Dispute</Button>}
                      </>
                    )}

                    {['completed_by_pro', 'pending_release', 'released', 'closed'].includes(b.status) && (
                      <Button size="xs" variant="outline" onClick={() => setInvoiceBooking(b)} icon={<FileText className="h-3 w-3" />}>Invoice</Button>
                    )}

                    {isHirer && b.status === 'released' && (
                      <Button size="xs" variant="brand" onClick={() => { setRatingFor({ booking: b, side: 'hirer' }); setStars(5); setReview(''); }} icon={<Star className="h-3 w-3" />}>Rate professional</Button>
                    )}

                    {!isHirer && ['completed_by_pro', 'pending_release', 'released', 'closed'].includes(b.status) && !b.feedbackByPro && (
                      <Button size="xs" variant="outline" onClick={() => { setRatingFor({ booking: b, side: 'pro' }); setStars(5); setReview(''); }} icon={<Star className="h-3 w-3" />}>Rate facility</Button>
                    )}

                    {['requested', 'pending_response', 'accepted'].includes(b.status) && (
                      <Button size="xs" variant="ghost" disabled={busy === b.id} onClick={() => act(b, 'cancel', 'Booking cancelled — escrow returned.')} icon={<X className="h-3 w-3" />}>Cancel</Button>
                    )}

                    {b.rating && (
                      <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-slate-400"><Stars value={b.rating} size={10} /> {b.rating}.0</span>
                    )}
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* detail & shift operations modal */}
      <Modal
        open={!!detail}
        onClose={() => setDetailId(null)}
        size="xl"
        title={detail?.roleTitle}
        subtitle={detail ? `${detail.ref} · ${fmtRange(detail.dateStart, detail.dateEnd)} · ${detail.timeSlot}` : ''}
        footer={detail ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Booked {relativeTime(detail.createdAt)} · Invoice {detail.invoiceNumber}</span>
            <Badge tone="teal">{statusMeta[detail.status]?.label || detail.status}</Badge>
          </div>
        ) : undefined}
      >
        {detail && (
          <BookingDetail
            booking={detail}
            viewerId={user?.id || ''}
            busy={busy === detail.id}
            swapCandidates={swapCandidates.filter((c) => c.userId !== detail.freelancerId)}
            onAction={act}
            onGpsCheckIn={() => gpsCheckIn(detail)}
            onCopy={copyShiftDetails}
            onOpenPack={() => setPackBooking(detail)}
            onOpenInvoice={() => setInvoiceBooking(detail)}
          />
        )}
      </Modal>

      {/* Pre-Shift Orientation Pack PDF Viewer Modal */}
      <PdfViewerModal
        open={!!livePackBooking}
        onClose={() => setPackBooking(null)}
        filePath={livePackBooking?.preShiftPack?.pdfUrl || '/docs/netcare-preshift-pack.pdf'}
        title={livePackBooking?.preShiftPack?.title || 'Pre-Shift Orientation Pack'}
        acknowledgedAt={livePackBooking?.preShiftPack?.acknowledgedAt}
        ackLoading={livePackBooking ? busy === livePackBooking.id : false}
        onAcknowledge={
          livePackBooking && livePackBooking.freelancerId === user?.id
            ? () => act(livePackBooking, 'ack-pack', 'Pre-shift orientation pack read & signed.')
            : undefined
        }
      />

      {/* Automated Invoice & Timesheet Modal */}
      <Modal
        open={!!invoiceBooking}
        onClose={() => setInvoiceBooking(null)}
        size="md"
        title={`Tax Invoice · ${invoiceBooking?.invoiceNumber || ''}`}
        subtitle={invoiceBooking ? `${invoiceBooking.ref} · ${fmtRange(invoiceBooking.dateStart, invoiceBooking.dateEnd)}` : ''}
        footer={invoiceBooking ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => window.print()} icon={<Printer className="h-3.5 w-3.5" />}>Print / Save PDF</Button>
            <Button size="sm" onClick={() => setInvoiceBooking(null)}>Close</Button>
          </div>
        ) : undefined}
      >
        {invoiceBooking && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-teal-900/10 bg-mint-50/50 p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-teal-700">MediGig ZA (Pty) Ltd</div>
                  <div className="text-[14px] font-extrabold text-ink-950">{invoiceBooking.roleTitle}</div>
                  <div className="text-[11px] text-slate-500">{invoiceBooking.location}</div>
                </div>
                <Badge tone={invoiceBooking.status === 'released' || invoiceBooking.status === 'closed' ? 'emerald' : 'teal'}>
                  {invoiceBooking.status === 'released' || invoiceBooking.status === 'closed' ? 'Settled' : 'Approved Timesheet'}
                </Badge>
              </div>
            </div>
            <div className="rounded-2xl border border-teal-900/10 bg-white p-4 text-[12px]">
              <div className="space-y-2">
                <div className="flex justify-between"><span className="text-slate-500">Daily locum fee ({invoiceBooking.days} day{invoiceBooking.days > 1 ? 's' : ''} @ {zar(invoiceBooking.rateCents)})</span><span className="font-semibold text-ink-950">{zar(invoiceBooking.rateCents * invoiceBooking.days)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Logged timesheet hours</span><span className="font-semibold text-ink-950">{invoiceBooking.timeTracking?.totalMinutes ? `${(invoiceBooking.timeTracking.totalMinutes / 60).toFixed(2)} hrs (${invoiceBooking.timeTracking.breakMinutes || 0}m breaks)` : invoiceBooking.timeSlot}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Marketplace escrow & compliance fee (5%)</span><span className="font-semibold text-ink-950">{zar(invoiceBooking.serviceFeeCents)}</span></div>
                {invoiceBooking.fastPayoutFeeCents ? (
                  <div className="flex justify-between text-amber-700"><span>Fast payout instant EFT fee (1.5%)</span><span>−{zar(invoiceBooking.fastPayoutFeeCents)}</span></div>
                ) : null}
                {(invoiceBooking.expenses || []).filter((e) => e.status === 'approved').map((e) => (
                  <div key={e.id} className="flex justify-between text-emerald-700"><span>Approved {e.category}</span><span>+{zar(e.amountCents)}</span></div>
                ))}
                <div className="flex justify-between border-t border-teal-900/10 pt-2 text-[14px] font-extrabold text-ink-950">
                  <span>Total billed</span>
                  <span>{zar(invoiceBooking.totalCents)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* rating modal (2-way feedback) */}
      <Modal
        open={!!ratingFor}
        onClose={() => setRatingFor(null)}
        size="sm"
        title={ratingFor?.side === 'pro' ? 'Post-shift facility feedback' : 'Rate this professional'}
        subtitle={ratingFor ? `${ratingFor.booking.counterpart?.name} · ${ratingFor.booking.ref}` : ''}
        footer={
          <Button
            className="w-full"
            onClick={async () => {
              if (!ratingFor) return;
              const action = ratingFor.side === 'pro' ? 'rate-hirer' : 'rate';
              await act(ratingFor.booking, action, 'Thanks — your feedback was saved.', { stars, review });
              setRatingFor(null);
            }}
            icon={<Star className="h-4 w-4" />}
          >
            Submit {stars}-star feedback
          </Button>
        }
      >
        <div className="space-y-4">
          <div className="flex justify-center gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} onClick={() => setStars(n)} className="transition hover:scale-110" aria-label={`${n} stars`}>
                <Star className={cn('h-8 w-8', n <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-300')} />
              </button>
            ))}
          </div>
          <Textarea placeholder={ratingFor?.side === 'pro' ? 'How was unit orientation, equipment readiness, and handover?' : 'How was the shift? Punctuality, notes, patient manner…'} value={review} onChange={(e) => setReview(e.target.value)} />
          <p className="text-[10px] text-slate-400">Keep operational feedback constructive — never include patient details.</p>
        </div>
      </Modal>
    </div>
  );
}

function BookingDetail({
  booking: b,
  viewerId,
  busy,
  swapCandidates,
  onAction,
  onGpsCheckIn,
  onCopy,
  onOpenPack,
  onOpenInvoice,
}: {
  booking: Booking;
  viewerId: string;
  busy: boolean;
  swapCandidates: { userId: string; name: string; profession: string; city: string }[];
  onAction: (b: Booking, action: string, label: string, body?: Record<string, any>) => Promise<void>;
  onGpsCheckIn: () => void;
  onCopy: (b: Booking) => void;
  onOpenPack: () => void;
  onOpenInvoice: () => void;
}) {
  const isHirer = b.hirerId === viewerId;
  const addressVisible = ['accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'released', 'closed', 'disputed'].includes(b.status);
  const stepIndex = ['requested', 'pending_response', 'accepted', 'in_progress', 'completed_by_pro', 'pending_release', 'released', 'closed'].indexOf(b.status);
  const progress = Math.max(8, Math.round(((stepIndex + 1) / 8) * 100));

  const tt = b.timeTracking || { breaks: [], breakMinutes: 0 };
  const onBreak = !!(tt.breaks?.length && !tt.breaks[tt.breaks.length - 1].end);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!tt.checkInAt || tt.checkOutAt) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [tt.checkInAt, tt.checkOutAt]);

  const [msgText, setMsgText] = useState('');
  const [exp, setExp] = useState({ category: 'Travel / Mileage', description: '', km: '', amount: '' });
  const [swapCand, setSwapCand] = useState('');
  const [swapReason, setSwapReason] = useState('');

  return (
    <div className="space-y-4">
      {!!b.conflicts?.length && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[11px] font-semibold text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Schedule conflict alert: overlaps with {b.conflicts.join(', ')}. Consider requesting a shift swap if unavailable.
        </div>
      )}

      {/* Escrow status & invoice */}
      <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Escrow & Settlement</span>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="xs" variant="ghost" onClick={onOpenInvoice} icon={<FileText className="h-3 w-3" />}>Invoice</Button>
            <Button size="xs" variant="ghost" onClick={() => onCopy(b)} icon={<Copy className="h-3 w-3" />}>Copy</Button>
            <Badge tone={b.escrowCents ? 'teal' : 'neutral'}>{b.escrowCents ? `${zar(b.escrowCents)} held` : 'Nothing held'}</Badge>
          </div>
        </div>
        <Progress value={progress} className="mt-2" />
        <div className="mt-2 flex justify-between text-[9px] text-slate-400">
          <span>Requested</span><span>Confirmed</span><span>Complete</span><span>Paid out</span>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
          {[
            { k: 'Professional pay', v: zar(b.rateCents * b.days) },
            { k: 'Service fee', v: zar(b.serviceFeeCents) },
            { k: 'Total', v: zar(b.totalCents) },
          ].map((x) => (
            <div key={x.k} className="rounded-xl bg-mint-50 px-2 py-2">
              <div className="text-[9px] font-semibold uppercase tracking-wider text-teal-700/60">{x.k}</div>
              <div className="mt-0.5 text-[12px] font-extrabold text-ink-950">{x.v}</div>
            </div>
          ))}
        </div>
      </div>

      {/* GPS Time Tracking & Pre-Shift Orientation Pack */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">GPS Check-In & Shift Timer</span>
            {tt.gpsDistanceKm !== undefined && (
              <Badge tone="emerald">{tt.gpsDistanceKm} km GPS verified</Badge>
            )}
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <div className="font-mono text-2xl font-extrabold tracking-tight text-ink-950" data-tick={tick}>
              {formatElapsed(tt.checkInAt, tt.checkOutAt)}
            </div>
            <div className="text-[10px] text-slate-500">
              Breaks: <span className="font-bold text-ink-900">{tt.breakMinutes || 0} min</span>
            </div>
          </div>
          {tt.totalMinutes !== undefined && (
            <div className="mt-1 text-[10px] font-semibold text-emerald-700">
              Net worked timesheet: {tt.totalMinutes} mins ({(tt.totalMinutes / 60).toFixed(2)} hrs)
            </div>
          )}
          {!isHirer && ['accepted', 'in_progress'].includes(b.status) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {!tt.checkInAt ? (
                <Button size="xs" variant="brand" loading={busy} onClick={onGpsCheckIn} icon={<LocateFixed className="h-3 w-3" />}>GPS Check-in</Button>
              ) : !tt.checkOutAt ? (
                <>
                  <Button size="xs" variant={onBreak ? 'amber' : 'outline'} loading={busy} onClick={() => onAction(b, 'break-toggle', onBreak ? 'Break ended.' : 'Break started.')} icon={<Coffee className="h-3 w-3" />}>
                    {onBreak ? 'End break' : 'Start break'}
                  </Button>
                  <Button size="xs" variant="brand" loading={busy} onClick={() => onAction(b, 'check-out', 'Clocked out — timesheet submitted.')} icon={<CheckCircle2 className="h-3 w-3" />}>
                    Clock out
                  </Button>
                </>
              ) : null}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Automated Pre-Shift Pack</span>
            {b.preShiftPack?.acknowledgedAt ? <Badge tone="emerald">Read & signed</Badge> : <Badge tone="amber">Required</Badge>}
          </div>
          <div className="mt-2 text-[12px] font-bold text-ink-950">{b.preShiftPack?.title || 'Facility Orientation Guide'}</div>
          <ul className="mt-1.5 space-y-1 text-[10px] text-slate-500">
            {(b.preShiftPack?.checklist || []).slice(0, 3).map((item) => (
              <li key={item} className="flex items-center gap-1.5">
                <span className={cn('h-1.5 w-1.5 rounded-full', b.preShiftPack?.acknowledgedAt ? 'bg-emerald-500' : 'bg-amber-400')} />
                {item}
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={onOpenPack} icon={<FileSearch className="h-3 w-3" />}>Open PDF & Search</Button>
            {!isHirer && !b.preShiftPack?.acknowledgedAt && (
              <Button size="xs" variant="brand" loading={busy} onClick={() => onAction(b, 'ack-pack', 'Pre-shift pack marked read & signed.')} icon={<Check className="h-3 w-3" />}>Mark Read & Sign</Button>
            )}
          </div>
        </div>
      </div>

      {/* Counterpart & Location */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">{isHirer ? 'Professional' : 'Practice'}</div>
          <div className="flex items-center gap-2.5">
            <Avatar name={b.counterpart?.name || 'MediGig'} src={b.counterpart?.avatarUrl} size="md" />
            <div className="min-w-0">
              <div className="flex items-center gap-1 text-[12px] font-bold text-ink-950">{b.counterpart?.name} {b.counterpart?.verified && <BadgeCheck className="h-3 w-3 text-teal-600" />}</div>
              <div className="text-[10px] text-slate-500">{b.counterpart?.profession}{b.counterpart?.specialty ? ` · ${b.counterpart.specialty}` : ''}</div>
              {b.counterpart?.rating ? <div className="mt-0.5 flex items-center gap-1 text-[9px] text-slate-400"><Stars value={b.counterpart.rating} size={9} /> {b.counterpart.rating} ({b.counterpart.reviewsCount})</div> : null}
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-1.5 text-[10px] font-semibold text-slate-700">
              <Phone className="h-3 w-3 text-teal-700" /> Relay: {b.counterpart?.maskedPhone || '+27 87 550 0411'}
            </span>
            {addressVisible && b.counterpart?.phone && (
              <a href={`tel:${b.counterpart.phone}`} className="inline-flex items-center gap-1.5 rounded-xl bg-mint-50 px-2.5 py-1.5 text-[10px] font-semibold text-teal-800">
                <Phone className="h-3 w-3" /> Direct: {b.counterpart.phone}
              </a>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Location</div>
          <div className="flex items-start gap-2">
            <span className={cn('mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg', addressVisible ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-400')}>
              <MapPin className="h-3.5 w-3.5" />
            </span>
            <div>
              <div className="text-[11px] font-semibold leading-snug text-ink-900">{b.location}</div>
              <div className="mt-0.5 text-[9px] text-slate-400">{b.city} · {b.distanceKm} km from you</div>
              {!addressVisible && <div className="mt-1 text-[9px] font-medium text-amber-700">Full address unlocks once the booking is accepted.</div>}
            </div>
          </div>
          {b.notes && <div className="mt-2.5 rounded-xl bg-slate-50 px-2.5 py-2 text-[10px] leading-relaxed text-slate-600">{b.notes}</div>}
        </div>
      </div>

      {/* Masked In-App Messaging */}
      <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
            <MessageSquare className="h-3 w-3 text-teal-700" /> Masked In-App Messaging
          </span>
          <Badge tone="teal">Personal number private</Badge>
        </div>
        <div className="max-h-36 space-y-2 overflow-y-auto rounded-xl bg-[#f7fbf9] p-2.5">
          {(b.messages || []).length === 0 && (
            <div className="text-center text-[10px] text-slate-400">No messages yet. Coordinate access codes or handovers here without sharing personal numbers.</div>
          )}
          {(b.messages || []).map((m) => {
            const mine = m.senderId === viewerId;
            return (
              <div key={m.id} className={cn('flex flex-col text-[11px]', mine ? 'items-end' : 'items-start')}>
                <div className={cn('max-w-[85%] rounded-2xl px-3 py-1.5', mine ? 'bg-ink-900 text-white' : 'border border-teal-900/10 bg-white text-ink-900')}>
                  <div className="text-[9px] opacity-65">{m.senderName} · {fmtTime(m.createdAt)}</div>
                  <div>{m.text}</div>
                </div>
              </div>
            );
          })}
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!msgText.trim()) return;
            await onAction(b, 'message', 'Message sent via masked relay.', { text: msgText });
            setMsgText('');
          }}
          className="mt-2 flex gap-2"
        >
          <Input value={msgText} onChange={(e) => setMsgText(e.target.value)} placeholder="Send gate code, parking note, or handover message…" className="h-9 text-[11px]" />
          <Button type="submit" size="sm" loading={busy} icon={<Send className="h-3.5 w-3.5" />}>Send</Button>
        </form>
      </div>

      {/* Travel, Lodging & Expense Claims + Shift Swaps */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400"><Plane className="h-3 w-3 text-teal-700" /> Travel & Expense Claims</span>
            <span className="text-[9px] text-slate-400">{(b.expenses || []).length} claims</span>
          </div>
          <div className="space-y-1.5">
            {(b.expenses || []).map((e) => (
              <div key={e.id} className="flex items-center justify-between gap-2 rounded-xl border border-teal-900/8 bg-mint-50/40 px-2.5 py-1.5 text-[10px]">
                <div className="min-w-0">
                  <div className="font-semibold text-ink-900">{e.category} · {zar(e.amountCents)}</div>
                  <div className="truncate text-[9px] text-slate-500">{e.description}{e.km ? ` · ${e.km} km` : ''}</div>
                </div>
                {e.status === 'pending' && isHirer ? (
                  <div className="flex gap-1">
                    <Button size="xs" variant="brand" onClick={() => onAction(b, 'resolve-expense', 'Expense approved & reimbursed.', { expenseId: e.id, decision: 'approve' })}>Approve</Button>
                    <Button size="xs" variant="ghost" onClick={() => onAction(b, 'resolve-expense', 'Expense declined.', { expenseId: e.id, decision: 'decline' })}>Decline</Button>
                  </div>
                ) : (
                  <Badge tone={e.status === 'approved' ? 'emerald' : e.status === 'declined' ? 'rose' : 'amber'}>{e.status}</Badge>
                )}
              </div>
            ))}
            {!(b.expenses || []).length && <div className="text-[10px] text-slate-400">No travel or lodging claims linked to this shift.</div>}
          </div>
          {!isHirer && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const cents = parseRand(exp.amount);
                if (cents < 100) return;
                await onAction(b, 'add-expense', 'Expense claim submitted.', { category: exp.category, description: exp.description || exp.category, km: exp.km ? Number(exp.km) : undefined, amountCents: cents });
                setExp({ category: 'Travel / Mileage', description: '', km: '', amount: '' });
              }}
              className="mt-2.5 grid grid-cols-2 gap-1.5"
            >
              <Select value={exp.category} onChange={(e) => setExp({ ...exp, category: e.target.value })} className="h-8 text-[10px]">
                <option>Travel / Mileage</option>
                <option>Accommodation</option>
                <option>Tolls / Flights</option>
                <option>Meals</option>
              </Select>
              <Input type="number" placeholder="Amount (ZAR)" value={exp.amount} onChange={(e) => setExp({ ...exp, amount: e.target.value })} className="h-8 text-[10px]" />
              <Input placeholder="Notes (e.g. Sandton -> Parktown)" value={exp.description} onChange={(e) => setExp({ ...exp, description: e.target.value })} className="col-span-2 h-8 text-[10px]" />
              <Button type="submit" size="xs" variant="outline" className="col-span-2" loading={busy}>Submit claim</Button>
            </form>
          )}
        </div>

        <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400"><RefreshCw className="h-3 w-3 text-teal-700" /> Shift Swap Workflow</span>
            {b.swapRequest && <Badge tone={b.swapRequest.status === 'approved' ? 'emerald' : b.swapRequest.status === 'declined' ? 'rose' : 'violet'}>{b.swapRequest.status}</Badge>}
          </div>
          {b.swapRequest ? (
            <div className="rounded-xl border border-teal-900/8 bg-mint-50/40 p-2.5 text-[10px]">
              <div className="font-semibold text-ink-900">Proposed replacement: {b.swapRequest.candidateName}</div>
              <div className="mt-0.5 text-slate-500">Reason: {b.swapRequest.reason}</div>
              {isHirer && b.swapRequest.status === 'pending' && (
                <div className="mt-2 flex gap-1.5">
                  <Button size="xs" variant="brand" onClick={() => onAction(b, 'resolve-swap', 'Swap approved.', { decision: 'approve' })}>Approve swap</Button>
                  <Button size="xs" variant="outline" onClick={() => onAction(b, 'resolve-swap', 'Swap declined.', { decision: 'decline' })}>Decline</Button>
                </div>
              )}
            </div>
          ) : !isHirer && ['accepted', 'pending_response'].includes(b.status) ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await onAction(b, 'request-swap', 'Swap request sent to practice.', { candidateId: swapCand, reason: swapReason || 'Schedule conflict' });
                setSwapReason('');
              }}
              className="space-y-1.5"
            >
              <Select value={swapCand} onChange={(e) => setSwapCand(e.target.value)} className="h-8 text-[10px]">
                <option value="">Open qualified locum pool</option>
                {swapCandidates.map((c) => <option key={c.userId} value={c.userId}>{c.name} ({c.profession})</option>)}
              </Select>
              <Input placeholder="Reason for swap" value={swapReason} onChange={(e) => setSwapReason(e.target.value)} className="h-8 text-[10px]" />
              <Button type="submit" size="xs" variant="outline" className="w-full" loading={busy}>Request shift swap</Button>
            </form>
          ) : (
            <div className="text-[10px] text-slate-400">No shift swap requested. Clinicians can propose a replacement colleague on accepted shifts.</div>
          )}
        </div>
      </div>

      {/* Activity timeline */}
      <div className="rounded-2xl border border-teal-900/10 bg-white p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">Activity</span>
          <span className="text-[9px] text-slate-400">{b.timeline?.length || 0} events</span>
        </div>
        <ol className="relative space-y-2.5 border-l border-teal-900/10 pl-4">
          {(b.timeline || []).map((t, i) => (
            <li key={i} className="relative">
              <span className={cn('absolute -left-[21px] top-1 h-2 w-2 rounded-full ring-2 ring-white', i === (b.timeline?.length || 1) - 1 ? 'bg-teal-600' : 'bg-slate-300')} />
              <div className="text-[11px] font-medium text-ink-900">{t.label}</div>
              <div className="text-[9px] text-slate-400">{fmtDate(t.at)} · {fmtTime(t.at)} · {t.by}</div>
            </li>
          ))}
          {!b.timeline?.length && <li className="text-[11px] text-slate-400">No events yet.</li>}
        </ol>
      </div>

      {(b.rating || b.review || b.feedbackByPro) && (
        <div className="grid gap-3 sm:grid-cols-2">
          {(b.rating || b.review) && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-amber-800"><Star className="h-3 w-3" /> Hirer review</div>
              <div className="mt-1 flex items-center gap-1"><Stars value={b.rating} size={12} /><span className="text-[11px] font-bold text-amber-900">{b.rating}.0</span></div>
              {b.review && <p className="mt-1 text-[11px] leading-relaxed text-amber-900/80">“{b.review}”</p>}
            </div>
          )}
          {b.feedbackByPro && (
            <div className="rounded-2xl border border-teal-200 bg-mint-50 p-4">
              <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.14em] text-teal-800"><Landmark className="h-3 w-3" /> Clinician facility rating</div>
              <div className="mt-1 flex items-center gap-1"><Stars value={b.feedbackByPro.stars} size={12} /><span className="text-[11px] font-bold text-teal-900">{b.feedbackByPro.stars}.0</span></div>
              {b.feedbackByPro.review && <p className="mt-1 text-[11px] leading-relaxed text-teal-900/80">“{b.feedbackByPro.review}”</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
