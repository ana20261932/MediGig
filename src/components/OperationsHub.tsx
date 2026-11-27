import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Award, BadgeCheck, BellRing, Calculator, Check, Copy, FileSearch,
  Megaphone, Plug, Send, Smartphone, Sparkles, Stethoscope, UserPlus, Users, Webhook,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/context';
import { CITIES, PROFESSIONS, cn, fmtDate, relativeTime, zar } from '../lib/utils';
import type { Booking, HubData, Role } from '../lib/types';
import { Badge, Button, Field, Input, SectionTitle, Segmented, Select, Textarea } from './ui';
import { PdfViewer, PdfViewerModal } from './PdfViewer';

type HubTab = 'pdf' | 'resources' | 'agency' | 'portal';

const SAMPLE_DOCS = [
  { label: 'Pre-Shift Orientation Pack', path: '/docs/netcare-preshift-pack.pdf', tag: '2 pages' },
  { label: 'SA ICU Sepsis & Ventilator Protocol', path: '/docs/sa-icu-clinical-protocol.pdf', tag: '2 pages' },
  { label: 'HPCSA & Indemnity Credential Pack', path: '/docs/hpcsa-credential-sample.pdf', tag: '1 page' },
];

export function OperationsHub() {
  const { me, mode, rbacRole, refresh, toast } = useApp();
  const isHiring = mode === 'hire' && rbacRole === 'admin';
  const [tab, setTab] = useState<HubTab>('pdf');
  const [selectedPdf, setSelectedPdf] = useState(SAMPLE_DOCS[0].path);
  const [modalPdf, setModalPdf] = useState<{ url: string; title: string } | null>(null);

  const [hub, setHub] = useState<HubData | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [busy, setBusy] = useState(false);

  // announcements form
  const [annForm, setAnnForm] = useState({ title: '', body: '', category: 'Announcement', kudosTo: '' });

  // campaign form
  const [campForm, setCampForm] = useState({
    channel: 'Email & SMS',
    targetCity: 'All cities',
    targetProfession: 'All professions',
    subject: '',
    message: '',
  });

  // white-label & integrations form
  const [wlName, setWlName] = useState('');
  const [wlTagline, setWlTagline] = useState('');
  const [payrollPartner, setPayrollPartner] = useState('Sage Payroll SA');

  // WorkOS directory & team provisioning
  const [workosInfo, setWorkosInfo] = useState<Awaited<ReturnType<typeof api.workosStatus>> | null>(null);
  const [rbacOverview, setRbacOverview] = useState<Awaited<ReturnType<typeof api.adminOverview>> | null>(null);
  const [rolesData, setRolesData] = useState<Awaited<ReturnType<typeof api.workosRoles>> | null>(null);
  const [provForm, setProvForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'hirer' as Role,
    city: 'Johannesburg',
    profession: 'Registered Nurse',
    practiceName: '',
  });

  // clinical calculators
  const [calcWeight, setCalcWeight] = useState('70');
  const [calcAge, setCalcAge] = useState('42');
  const [calcCreat, setCalcCreat] = useState('88');
  const [calcSex, setCalcSex] = useState<'m' | 'f'>('m');
  const [calcDoseMgKg, setCalcDoseMgKg] = useState('15');
  const [calcVolMl, setCalcVolMl] = useState('1000');
  const [calcHours, setCalcHours] = useState('8');
  const [calcDropFactor, setCalcDropFactor] = useState('20');

  const load = useCallback(async () => {
    try {
      const [h, b, wos, roles, adminOv] = await Promise.all([
        api.hub(),
        api.bookings(),
        api.workosStatus().catch(() => null),
        api.workosRoles().catch(() => null),
        rbacRole === 'admin' ? api.adminOverview().catch(() => null) : Promise.resolve(null),
      ]);
      setHub(h);
      setBookings(b.bookings);
      setWlName(h.integrations.whiteLabelName);
      setWlTagline(h.integrations.appTagline);
      setPayrollPartner(h.integrations.payrollPartner);
      if (wos) setWorkosInfo(wos);
      if (roles) setRolesData(roles);
      if (adminOv) setRbacOverview(adminOv);
    } catch {}
  }, [rbacRole]);

  useEffect(() => { load(); }, [load]);

  const crCl = useMemo(() => {
    const w = Number(calcWeight) || 0;
    const a = Number(calcAge) || 0;
    const cr = Number(calcCreat) || 1;
    if (w <= 0 || a <= 0 || cr <= 0) return 0;
    // Cockcroft-Gault using SI creatinine (umol/L -> factor 1.23 male, 1.04 female)
    const factor = calcSex === 'm' ? 1.23 : 1.04;
    return Math.round(((140 - a) * w * factor) / cr);
  }, [calcWeight, calcAge, calcCreat, calcSex]);

  const paedDoseMg = Math.round((Number(calcWeight) || 0) * (Number(calcDoseMgKg) || 0));
  const dropsPerMin = useMemo(() => {
    const v = Number(calcVolMl) || 0;
    const h = Number(calcHours) || 1;
    const df = Number(calcDropFactor) || 20;
    return h > 0 ? Math.round((v * df) / (h * 60)) : 0;
  }, [calcVolMl, calcHours, calcDropFactor]);

  const atsStages: { key: 'screening' | 'credentialed' | 'placed'; label: string }[] = [
    { key: 'screening', label: 'Screening' },
    { key: 'credentialed', label: 'Credentialed' },
    { key: 'placed', label: 'Placed' },
  ];

  async function postAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    if (!annForm.title.trim() || !annForm.body.trim()) return;
    setBusy(true);
    try {
      await api.postAnnouncement(annForm);
      setAnnForm({ title: '', body: '', category: 'Announcement', kudosTo: '' });
      toast('Announcement published.', 'success');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not publish announcement.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function sendCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!campForm.subject.trim() || !campForm.message.trim()) return;
    setBusy(true);
    try {
      const res = await api.sendCampaign(campForm);
      setCampForm({ ...campForm, subject: '', message: '' });
      toast(`Campaign sent to ${res.campaign.recipientCount} matching clinician(s).`, 'success');
      await load();
      await refresh();
    } catch (err: any) {
      toast(err?.message || 'Campaign failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveWhiteLabel() {
    if (!hub) return;
    setBusy(true);
    try {
      await api.saveIntegrations({
        whiteLabelName: wlName,
        appTagline: wlTagline,
        payrollPartner,
        webhooks: hub.integrations.webhooks,
      });
      toast('Portal branding & API integrations saved.', 'success');
      await load();
    } catch (err: any) {
      toast(err?.message || 'Could not save settings.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function provisionTeamUser(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.provisionUser({
        ...provForm,
        practiceName: provForm.practiceName || me?.hirer?.practiceName || 'Partner Facility',
      });
      toast(
        res.workos?.provisioned
          ? `${res.user.name} created in WorkOS (${res.workos.userId}).`
          : `${res.user.name} created in MediGig.`,
        'success',
      );
      setProvForm({
        name: '',
        email: '',
        password: '',
        role: 'hirer',
        city: 'Johannesburg',
        profession: 'Registered Nurse',
        practiceName: '',
      });
      await load();
      await refresh();
    } catch (err: any) {
      toast(err?.message || 'Could not provision account.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-brand-700/70">Clinical & Staffing Operations</div>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-950 sm:text-3xl">Documents, Protocols & Agency Hub</h1>
          <p className="mt-1 max-w-2xl text-[12px] text-slate-600">
            Read & search clinical PDFs, run clinical calculators, track ATS onboarding, send targeted SMS/email shift blasts, and manage API integrations.
          </p>
        </div>
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'pdf', label: 'PDF Reader', icon: <FileSearch className="h-3.5 w-3.5" /> },
            { value: 'resources', label: 'Resources & News', icon: <Stethoscope className="h-3.5 w-3.5" /> },
            { value: 'agency', label: 'ATS & Campaigns', icon: <Users className="h-3.5 w-3.5" /> },
            { value: 'portal', label: 'Portal & API', icon: <Webhook className="h-3.5 w-3.5" /> },
          ]}
        />
      </div>

      {/* TAB 1: PDF Document Viewer & Keyword Search */}
      {tab === 'pdf' && (
        <div className="space-y-4">
          <div className="card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-bold text-ink-950">Library Documents</div>
                <div className="text-[10px] text-slate-500">Select a preloaded South African medical document, enter a file path, or upload your own PDF to extract and search text.</div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_DOCS.map((doc) => (
                  <button
                    key={doc.path}
                    type="button"
                    onClick={() => setSelectedPdf(doc.path)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold transition',
                      selectedPdf === doc.path
                        ? 'border-teal-700 bg-teal-700 text-white'
                        : 'border-teal-900/12 bg-white text-ink-800 hover:bg-mint-50',
                    )}
                  >
                    <FileSearch className="h-3 w-3" />
                    {doc.label}
                    <span className="opacity-75">({doc.tag})</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <PdfViewer
            filePath={selectedPdf}
            allowSourceControls
            viewportHeightClass="h-[540px]"
          />
        </div>
      )}

      {/* TAB 2: Clinical Resources, Announcements & Staff Recognition */}
      {tab === 'resources' && (
        <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          <div className="space-y-5">
            <section className="card p-4 sm:p-5">
              <SectionTitle
                eyebrow="Home Tab"
                title="Announcements & staff recognition"
                sub="Facility policy updates, clinical alerts, and clinician kudos."
              />
              <div className="space-y-2.5">
                {(hub?.announcements || []).map((a) => (
                  <div key={a.id} className="rounded-2xl border border-teal-900/10 bg-white p-3.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={a.category === 'Recognition' ? 'emerald' : a.category === 'Policy' ? 'amber' : 'teal'}>
                        {a.category === 'Recognition' ? <Award className="h-3 w-3" /> : <Megaphone className="h-3 w-3" />}
                        {a.category}
                      </Badge>
                      <span className="text-[12px] font-bold text-ink-950">{a.title}</span>
                      <span className="ml-auto text-[9px] text-slate-400">{relativeTime(a.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600">{a.body}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span>By {a.author}{a.kudosTo ? ` · Kudos to ${a.kudosTo}` : ''}</span>
                      {a.pdfUrl && (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setModalPdf({ url: a.pdfUrl!, title: a.title })}
                          icon={<FileSearch className="h-3 w-3" />}
                        >
                          Open Protocol PDF
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={postAnnouncement} className="mt-4 rounded-2xl border border-teal-900/10 bg-mint-50/50 p-3.5">
                <div className="mb-2 text-[11px] font-bold text-ink-900">Post announcement or staff recognition</div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <Input placeholder="Headline" value={annForm.title} onChange={(e) => setAnnForm({ ...annForm, title: e.target.value })} />
                  <Select value={annForm.category} onChange={(e) => setAnnForm({ ...annForm, category: e.target.value })}>
                    <option value="Announcement">Announcement</option>
                    <option value="Recognition">Staff Recognition / Kudos</option>
                    <option value="Policy">Clinical Policy</option>
                  </Select>
                  {annForm.category === 'Recognition' && (
                    <Input placeholder="Recognized clinician name" value={annForm.kudosTo} onChange={(e) => setAnnForm({ ...annForm, kudosTo: e.target.value })} className="sm:col-span-2" />
                  )}
                  <Textarea placeholder="Message to locums and practice staff…" value={annForm.body} onChange={(e) => setAnnForm({ ...annForm, body: e.target.value })} className="sm:col-span-2" />
                </div>
                <div className="mt-2 flex justify-end">
                  <Button type="submit" size="sm" loading={busy} icon={<Megaphone className="h-3.5 w-3.5" />}>Publish</Button>
                </div>
              </form>
            </section>
          </div>

          <div className="space-y-5">
            <section className="card p-4 sm:p-5">
              <SectionTitle
                eyebrow="On-Shift Support"
                title="Clinical calculators & protocols"
                sub="Bedside reference formulas for quick verification during shifts."
                action={<Calculator className="h-4 w-4 text-teal-700" />}
              />
              <div className="space-y-3">
                <div className="rounded-2xl border border-teal-900/10 bg-white p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-ink-950">Creatinine Clearance (Cockcroft-Gault)</span>
                    <Badge tone="teal">{crCl} mL/min</Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <Field label="Age (y)"><Input type="number" value={calcAge} onChange={(e) => setCalcAge(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="Weight (kg)"><Input type="number" value={calcWeight} onChange={(e) => setCalcWeight(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="SCr (µmol/L)"><Input type="number" value={calcCreat} onChange={(e) => setCalcCreat(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="Sex">
                      <Select value={calcSex} onChange={(e) => setCalcSex(e.target.value as 'm' | 'f')} className="h-8 text-[11px]">
                        <option value="m">Male</option>
                        <option value="f">Female</option>
                      </Select>
                    </Field>
                  </div>
                </div>

                <div className="rounded-2xl border border-teal-900/10 bg-white p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-ink-950">Weight-Based Medication Dose</span>
                    <Badge tone="emerald">{paedDoseMg} mg/dose</Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <Field label="Patient weight (kg)"><Input type="number" value={calcWeight} onChange={(e) => setCalcWeight(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="Dose (mg/kg)"><Input type="number" value={calcDoseMgKg} onChange={(e) => setCalcDoseMgKg(e.target.value)} className="h-8 text-[11px]" /></Field>
                  </div>
                </div>

                <div className="rounded-2xl border border-teal-900/10 bg-white p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-ink-950">IV Gravity Drip Rate</span>
                    <Badge tone="sky">{dropsPerMin} drops/min</Badge>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <Field label="Volume (mL)"><Input type="number" value={calcVolMl} onChange={(e) => setCalcVolMl(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="Hours"><Input type="number" value={calcHours} onChange={(e) => setCalcHours(e.target.value)} className="h-8 text-[11px]" /></Field>
                    <Field label="Drop factor">
                      <Select value={calcDropFactor} onChange={(e) => setCalcDropFactor(e.target.value)} className="h-8 text-[11px]">
                        <option value="20">20 gtt/mL (Macro)</option>
                        <option value="60">60 gtt/mL (Micro)</option>
                        <option value="15">15 gtt/mL (Blood)</option>
                      </Select>
                    </Field>
                  </div>
                </div>

                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => setModalPdf({ url: '/docs/sa-icu-clinical-protocol.pdf', title: 'SA Adult Sepsis & ICU Ventilator Protocol' })}
                  icon={<FileSearch className="h-3.5 w-3.5" />}
                >
                  Open SA Clinical Protocol PDF & Search
                </Button>
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 3: Applicant Tracking System (ATS), Expiry Monitor & Mass Campaigns */}
      {tab === 'agency' && (
        <div className="space-y-5">
          {/* Expiry alerts monitor */}
          <section className="card p-4 sm:p-5">
            <SectionTitle
              eyebrow="Automated Compliance"
              title="Credential expiry radar (60-day window)"
              sub="Licenses, indemnity and mandatory training expiring soon across your active workspace."
              action={
                <Button
                  size="xs"
                  variant="amber"
                  loading={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await api.scanExpiry();
                      await refresh();
                      toast(`Dispatched ${res.alerted} expiry alert notification(s).`, 'success');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  icon={<BellRing className="h-3 w-3" />}
                >
                  Trigger expiry alerts
                </Button>
              }
            />
            {(hub?.expiryAlerts || []).length === 0 ? (
              <div className="rounded-xl border border-dashed border-teal-900/15 p-3 text-center text-[11px] text-slate-400">All tracked licenses and training certificates are valid beyond 60 days.</div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {hub!.expiryAlerts.map((a, idx) => (
                  <div key={`${a.userId}-${idx}`} className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[11px] font-bold text-ink-950">{a.name}</div>
                      <div className="truncate text-[10px] text-slate-600">{a.certName} ({a.category})</div>
                      <div className="mt-1 text-[9px] font-bold text-amber-800">
                        {a.daysLeft <= 0 ? 'Expired' : `Expires in ${a.daysLeft} days`} · {a.expiresAt}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
            {/* ATS pipeline */}
            <section className="card p-4 sm:p-5">
              <SectionTitle
                eyebrow="Applicant Tracking System"
                title="Candidate onboarding & placement pipeline"
                sub="Track clinicians from initial request through credential checks to shift placement."
              />
              <div className="grid gap-3 sm:grid-cols-3">
                {atsStages.map((stage) => {
                  const items = bookings.filter((b) => (b.atsStage || 'screening') === stage.key).slice(0, 6);
                  return (
                    <div key={stage.key} className="rounded-2xl border border-teal-900/10 bg-mint-50/40 p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="text-[11px] font-bold text-ink-950">{stage.label}</span>
                        <Badge tone="teal">{items.length}</Badge>
                      </div>
                      <div className="space-y-2">
                        {items.map((b) => (
                          <div key={b.id} className="rounded-xl border border-teal-900/8 bg-white p-2.5 text-[10px]">
                            <div className="truncate font-bold text-ink-950">{b.counterpart?.name || b.ref}</div>
                            <div className="truncate text-slate-500">{b.roleTitle}</div>
                            <div className="mt-1 flex items-center justify-between text-[9px] text-slate-400">
                              <span>{fmtDate(b.dateStart, { year: false })}</span>
                              <span>{zar(b.rateCents)}</span>
                            </div>
                            {isHiring && stage.key !== 'placed' && (
                              <Button
                                size="xs"
                                variant="soft"
                                className="mt-2 w-full"
                                onClick={async () => {
                                  const next = stage.key === 'screening' ? 'credentialed' : 'placed';
                                  await api.bookingAction(b.id, 'ats-stage', { stage: next });
                                  toast(`Moved to ${next}.`, 'success');
                                  load();
                                }}
                                icon={<Check className="h-2.5 w-2.5" />}
                              >
                                Move to {stage.key === 'screening' ? 'Credentialed' : 'Placed'}
                              </Button>
                            )}
                          </div>
                        ))}
                        {items.length === 0 && <div className="py-4 text-center text-[10px] text-slate-400">None in stage</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Mass Email & SMS Campaigns */}
            <section className="card p-4 sm:p-5">
              <SectionTitle
                eyebrow="Multi-Channel Campaigns"
                title="Mass Email & SMS workflows"
                sub="Broadcast open shift alerts to targeted specialties and cities."
              />
              <form onSubmit={sendCampaign} className="space-y-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <Select value={campForm.channel} onChange={(e) => setCampForm({ ...campForm, channel: e.target.value })} className="h-9 text-[11px]">
                    <option>Email & SMS</option>
                    <option>SMS</option>
                    <option>In-App Push</option>
                  </Select>
                  <Select value={campForm.targetCity} onChange={(e) => setCampForm({ ...campForm, targetCity: e.target.value })} className="h-9 text-[11px]">
                    <option>All cities</option>
                    {CITIES.map((c) => <option key={c}>{c}</option>)}
                  </Select>
                  <Select value={campForm.targetProfession} onChange={(e) => setCampForm({ ...campForm, targetProfession: e.target.value })} className="h-9 text-[11px]">
                    <option>All professions</option>
                    {PROFESSIONS.map((p) => <option key={p}>{p}</option>)}
                  </Select>
                </div>
                <Input placeholder="Campaign subject (e.g. Weekend ICU Standby Cover)" value={campForm.subject} onChange={(e) => setCampForm({ ...campForm, subject: e.target.value })} />
                <Textarea placeholder="Broadcast message — includes rate, dates, and unit info…" value={campForm.message} onChange={(e) => setCampForm({ ...campForm, message: e.target.value })} />
                <Button type="submit" size="sm" className="w-full" loading={busy} icon={<Send className="h-3.5 w-3.5" />}>Send broadcast campaign</Button>
              </form>

              <div className="mt-4 space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Recent campaigns</div>
                {(hub?.campaigns || []).slice(0, 3).map((c) => (
                  <div key={c.id} className="rounded-xl border border-teal-900/8 bg-white px-3 py-2 text-[10px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold text-ink-950">{c.subject}</span>
                      <Badge tone="teal">{c.recipientCount} sent</Badge>
                    </div>
                    <div className="mt-0.5 text-[9px] text-slate-400">{c.channel} · {c.targetCity} · {c.targetProfession} · {relativeTime(c.sentAt)}</div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}

      {/* TAB 4: White-Label Branded App & Custom API Integrations */}
      {tab === 'portal' && (
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="card p-4 sm:p-5">
            <SectionTitle
              eyebrow="White-Label App"
              title="Custom-branded staffing portal"
              sub="Configure your hospital group or agency identity across web, iOS App Store, and Google Play."
            />
            <div className="space-y-3">
              <Field label="Portal / mobile app brand name">
                <Input value={wlName} onChange={(e) => setWlName(e.target.value)} />
              </Field>
              <Field label="Storefront tagline">
                <Input value={wlTagline} onChange={(e) => setWlTagline(e.target.value)} />
              </Field>
              <div className="rounded-2xl border border-teal-900/10 bg-ink-950 p-4 text-white">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-2xl bg-brand-500 text-white shadow-lg">
                    <Smartphone className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[14px] font-extrabold">{wlName || 'MediGig Partner'} <BadgeCheck className="h-3.5 w-3.5 text-brand-400" /></div>
                    <div className="truncate text-[10px] text-mint-100/70">{wlTagline || 'Verified healthcare shifts'}</div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2 text-[9px] text-mint-200/80">
                  <span className="rounded-full bg-white/10 px-2.5 py-1">Google Play · 4.9★</span>
                  <span className="rounded-full bg-white/10 px-2.5 py-1">App Store · 4.9★</span>
                  <span className="rounded-full bg-white/10 px-2.5 py-1">POPIA & HPCSA Synced</span>
                </div>
              </div>
              <Button size="sm" loading={busy} onClick={saveWhiteLabel} icon={<Sparkles className="h-3.5 w-3.5" />}>Save white-label config</Button>
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <SectionTitle
              eyebrow="Payroll & API"
              title="Custom API & payroll integrations"
              sub="Sync approved timesheets, invoices, and credential verifications into your ERP."
            />
            <div className="space-y-3">
              <Field label="Automated payroll integration partner">
                <Select value={payrollPartner} onChange={(e) => setPayrollPartner(e.target.value)}>
                  <option>Sage Payroll SA</option>
                  <option>SimplePay South Africa</option>
                  <option>Xero ZA Payroll</option>
                  <option>PaySpace Enterprise</option>
                </Select>
              </Field>

              <div className="rounded-xl border border-teal-900/10 bg-mint-50/50 p-3">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="font-bold uppercase tracking-wider text-slate-500">REST API Key</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(hub?.integrations.apiKeyMasked || 'mg_live_••••••••84f2').catch(() => {});
                      toast('API key identifier copied.', 'info');
                    }}
                    className="inline-flex items-center gap-1 font-bold text-teal-700 hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </div>
                <div className="mt-1 font-mono text-[12px] font-bold text-ink-950">{hub?.integrations.apiKeyMasked || 'mg_live_••••••••••••84f2'}</div>
              </div>

              <div className="space-y-2">
                {(hub?.integrations.webhooks || []).map((w) => (
                  <label key={w.id} className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-teal-900/8 bg-white px-3 py-2.5 text-[11px]">
                    <div className="flex items-center gap-2">
                      <Plug className="h-3.5 w-3.5 text-teal-700" />
                      <div>
                        <div className="font-semibold text-ink-950">{w.name}</div>
                        <div className="font-mono text-[9px] text-slate-400">Event: {w.event}</div>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={w.active}
                      onChange={(e) => {
                        if (!hub) return;
                        const nextHooks = hub.integrations.webhooks.map((x) => (x.id === w.id ? { ...x, active: e.target.checked } : x));
                        setHub({ ...hub, integrations: { ...hub.integrations, webhooks: nextHooks } });
                      }}
                      className="h-4 w-4 accent-teal-700"
                    />
                  </label>
                ))}
              </div>
              <Button size="sm" variant="outline" loading={busy} onClick={saveWhiteLabel} icon={<Check className="h-3.5 w-3.5" />}>Save integration webhooks</Button>
            </div>
          </section>

          <section className="card p-4 sm:p-5 lg:col-span-2">
            <SectionTitle
              eyebrow="WorkOS AuthKit & RBAC"
              title="Role-Based Access Control (customer vs. admin)"
              sub="Single login flow with WorkOS JWT role inspection and server-protected routes (/customer-dashboard vs. /admin-dashboard)."
              action={
                <span className={cn('text-[11px] font-semibold', workosInfo?.configured ? 'text-emerald-700' : 'text-amber-700')}>
                  {workosInfo?.configured ? `${workosInfo.usersCount} WorkOS users · ${workosInfo.orgsCount} orgs` : 'Connecting WorkOS'}
                </span>
              }
            />

            <div className="mb-5 grid gap-3 sm:grid-cols-3">
              {(rolesData?.roles || workosInfo?.roles || []).map((role) => (
                <div key={role.id} className="rounded-xl border border-teal-900/10 bg-white p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-ink-950">{role.name}</span>
                    <span className="font-mono text-[10px] font-semibold text-teal-800">{role.slug}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600">{role.description || 'WorkOS Environment Role'}</p>
                  <div className="mt-2 font-mono text-[10px] text-slate-400">
                    Route: {role.slug === 'admin' ? '/admin-dashboard' : '/customer-dashboard'}
                  </div>
                </div>
              ))}
              <div className="rounded-xl border border-teal-900/10 bg-[#f6faf8] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-bold text-ink-950">AuthKit Endpoint URLs</div>
                  <button
                    type="button"
                    onClick={() => {
                      const uri = rolesData?.callbackUrl || workosInfo?.callbackUrl || `${window.location.origin}/api/auth/callback`;
                      navigator.clipboard?.writeText(uri).catch(() => {});
                      toast('Callback URI copied.', 'info');
                    }}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-teal-700 hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy Callback
                  </button>
                </div>
                <div className="mt-1.5 space-y-1 font-mono text-[10px] text-teal-800">
                  <div className="truncate" title={rolesData?.callbackUrl}>Callback: {rolesData?.callbackUrl || '/api/auth/callback'}</div>
                  <div className="truncate" title={rolesData?.initiateLoginUrl}>Login URI: {rolesData?.initiateLoginUrl || '/api/auth/workos/authorize'}</div>
                  <div className="truncate" title={rolesData?.signOutUrl}>Sign-out: {rolesData?.signOutUrl || '/'}</div>
                  <div className="truncate" title={rolesData?.signUpUrl}>Sign-up: {rolesData?.signUpUrl || 'https://urbane-coffee-48-staging.authkit.app/signup'}</div>
                  <div className="truncate" title={rolesData?.inviteUrl}>Invite: {rolesData?.inviteUrl || 'https://urbane-coffee-48-staging.authkit.app/invite'}</div>
                  <div className="truncate" title={rolesData?.resetPasswordUrl}>Reset: {rolesData?.resetPasswordUrl || 'https://urbane-coffee-48-staging.authkit.app/reset-password'}</div>
                </div>
                <div className="mt-2 text-[11px] text-slate-600">
                  {rolesData?.authkitEnabled ? 'Hosted AuthKit SSO active' : 'Set WORKOS_CLIENT_ID to enable hosted AuthKit redirect alongside password login'}
                </div>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {rbacOverview ? 'RBAC User Directory & Route Guards' : 'Synced WorkOS accounts'}
                </div>
                {rbacOverview?.managedUsers?.length ? (
                  <div className="divide-y divide-teal-900/8 rounded-xl border border-teal-900/10 bg-white">
                    {rbacOverview.managedUsers.slice(0, 7).map((u) => (
                      <div key={u.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ink-950">{u.name}</div>
                          <div className="truncate text-[11px] text-slate-500">
                            {u.email} · <span className="font-mono text-[10px]">{u.landingPath}</span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className={cn('text-[11px] font-semibold', u.rbacRole === 'admin' ? 'text-teal-800' : 'text-slate-600')}>
                            {u.rbacRole}
                          </span>
                          {u.id !== me?.user?.id && (
                            <Button
                              size="xs"
                              variant="outline"
                              loading={busy}
                              onClick={async () => {
                                const next = u.rbacRole === 'admin' ? 'customer' : 'admin';
                                setBusy(true);
                                try {
                                  await api.assignRbacRole(u.id, next);
                                  toast(`${u.name} updated to RBAC role "${next}".`, 'success');
                                  await load();
                                  await refresh();
                                } catch (err: any) {
                                  toast(err?.message || 'Could not update role.', 'error');
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            >
                              Make {u.rbacRole === 'admin' ? 'customer' : 'admin'}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (workosInfo?.users || []).length === 0 ? (
                  <div className="rounded-xl border border-dashed border-teal-900/15 p-4 text-center text-[11px] text-slate-500">
                    New user registrations and provisioned team accounts appear here automatically.
                  </div>
                ) : (
                  <div className="divide-y divide-teal-900/8 rounded-xl border border-teal-900/10 bg-white">
                    {workosInfo!.users.slice(0, 6).map((wu) => (
                      <div key={wu.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]">
                        <div className="min-w-0">
                          <div className="truncate font-semibold text-ink-950">
                            {[wu.firstName, wu.lastName].filter(Boolean).join(' ') || wu.email}
                          </div>
                          <div className="truncate text-[11px] text-slate-500">{wu.email}</div>
                        </div>
                        <div className="text-right font-mono text-[10px] text-teal-800">
                          {wu.id.slice(0, 14)}…
                          <div className="font-sans text-[10px] text-slate-400">
                            {String(wu.metadata?.rbacRole || wu.metadata?.role || 'customer')}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {isHiring ? (
                <form onSubmit={provisionTeamUser} className="space-y-3 rounded-2xl border border-teal-900/10 bg-[#f7fbf9] p-4">
                  <div className="text-[12px] font-bold text-ink-950">Create WorkOS user & assign RBAC role</div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Input placeholder="Full name" value={provForm.name} onChange={(e) => setProvForm((f) => ({ ...f, name: e.target.value }))} required />
                    <Select value={provForm.role} onChange={(e) => setProvForm((f) => ({ ...f, role: e.target.value as Role }))}>
                      <option value="hirer">Admin · Facility Approver</option>
                      <option value="freelancer">Customer · Medical Professional</option>
                      <option value="both">Admin + Customer (Both)</option>
                    </Select>
                    <Input type="email" placeholder="Work email" value={provForm.email} onChange={(e) => setProvForm((f) => ({ ...f, email: e.target.value }))} required />
                    <Input type="password" placeholder="Temp password (8+ chars)" value={provForm.password} onChange={(e) => setProvForm((f) => ({ ...f, password: e.target.value }))} required />
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Select value={provForm.city} onChange={(e) => setProvForm((f) => ({ ...f, city: e.target.value }))}>
                      {CITIES.map((c) => <option key={c}>{c}</option>)}
                    </Select>
                    {provForm.role === 'hirer' ? (
                      <Input placeholder="Facility / clinic name" value={provForm.practiceName} onChange={(e) => setProvForm((f) => ({ ...f, practiceName: e.target.value }))} />
                    ) : (
                      <Select value={provForm.profession} onChange={(e) => setProvForm((f) => ({ ...f, profession: e.target.value }))}>
                        {PROFESSIONS.map((p) => <option key={p}>{p}</option>)}
                      </Select>
                    )}
                  </div>
                  <Button type="submit" size="sm" loading={busy} icon={<UserPlus className="h-3.5 w-3.5" />}>
                    Provision account in WorkOS
                  </Button>
                </form>
              ) : (
                <div className="rounded-2xl border border-teal-900/10 bg-[#f7fbf9] p-4 text-[12px] text-slate-600">
                  <div className="font-bold text-ink-950">Active WorkOS RBAC Session</div>
                  <p className="mt-1">
                    Signed in as <span className="font-semibold text-ink-950">{me?.user?.email}</span> with role <span className="font-mono font-semibold text-teal-800">{rbacRole}</span> (routed to <span className="font-mono text-[11px]">/customer-dashboard</span>).
                  </p>
                  <p className="mt-2 text-[11px] text-slate-500">
                    Admin routes (`/admin-dashboard` and `/api/admin/*`) are protected and require the <span className="font-mono">admin</span> WorkOS role.
                  </p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <PdfViewerModal
        open={!!modalPdf}
        onClose={() => setModalPdf(null)}
        filePath={modalPdf?.url}
        title={modalPdf?.title}
      />
    </div>
  );
}
