import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SUPABASE_PROJECT_REF = process.env.SUPABASE_PROJECT_REF || 'vhxdebxbctkauiuyygnj';
const SUPABASE_ACCESS_TOKEN = process.env.SUPABASE_ACCESS_TOKEN || '';

const migrationFile = path.join(ROOT, 'supabase', 'migrations', '20261126_medigig_features.sql');
const schemaSql = fs.readFileSync(migrationFile, 'utf8');

const esc = (v) => String(v ?? '').replace(/'/g, "''");
const sqlStr = (v) => (v == null || v === '' ? 'NULL' : `'${esc(v)}'`);
const sqlJson = (v) => `'${esc(JSON.stringify(v ?? {}))}'::jsonb`;
const sqlJsonArr = (v) => `'${esc(JSON.stringify(Array.isArray(v) ? v : []))}'::jsonb`;

async function executeSql(query) {
  if (!SUPABASE_ACCESS_TOKEN) {
    throw new Error('SUPABASE_ACCESS_TOKEN env var is required to run DDL SQL via the Supabase Management API.');
  }
  const res = await fetch(`https://api.supabase.com/v1/projects/${SUPABASE_PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`SQL execution error (${res.status}): ${text}`);
  }
  return res.json();
}

async function main() {
  const dbPath = path.join(ROOT, 'server', 'data', 'db.json');
  let db;
  if (fs.existsSync(dbPath)) {
    db = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
  } else {
    ({ db } = await import('../server/db.js'));
  }

  if (!SUPABASE_ACCESS_TOKEN) {
    console.log('No SUPABASE_ACCESS_TOKEN provided; running PostgREST upsert sync via server/supabase.js...');
    const { syncDbToSupabase } = await import('../server/supabase.js');
    await syncDbToSupabase(db);
    console.log('✓ PostgREST upsert sync completed. Apply supabase/migrations/20261126_medigig_features.sql in Supabase SQL Editor if schema changes are pending.');
    return;
  }

  console.log('1. Applying schema migration to Supabase...');
  await executeSql(schemaSql);
  console.log('✓ Schema, columns, RLS and policies updated.');

  console.log('2. Upserting records from server/data/db.json...');

  for (const u of db.users || []) {
    await executeSql(`
      INSERT INTO users (id, name, email, phone, role, password_hash, city, wallet_cents, initials, avatar_url, verified, created_at)
      VALUES (
        '${esc(u.id)}', '${esc(u.name)}', '${esc(u.email)}', ${sqlStr(u.phone)},
        '${esc(u.role)}', ${sqlStr(u.passwordHash)}, ${sqlStr(u.city)}, ${u.walletCents || 0},
        ${sqlStr(u.initials)}, ${sqlStr(u.avatarUrl)}, ${Boolean(u.verified)}, '${esc(u.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name, email = EXCLUDED.email, phone = EXCLUDED.phone,
        role = EXCLUDED.role, city = EXCLUDED.city, wallet_cents = EXCLUDED.wallet_cents,
        initials = EXCLUDED.initials, avatar_url = EXCLUDED.avatar_url, verified = EXCLUDED.verified;
    `);
  }

  for (const f of db.freelancers || []) {
    await executeSql(`
      INSERT INTO freelancers (user_id, profession, specialty, years_experience, daily_rate_cents, max_distance_km, available_dates, skills, education, certifications, bio, rating, reviews_count, completed_gigs, verified, city, lat, lng)
      VALUES (
        '${esc(f.userId)}', '${esc(f.profession)}', '${esc(f.specialty)}', ${f.yearsExperience || 0},
        ${f.dailyRateCents || 150000}, ${f.maxDistanceKm || 50},
        ${sqlJsonArr(f.availableDates)}, ${sqlJsonArr(f.skills)}, ${sqlJsonArr(f.education)}, ${sqlJsonArr(f.certifications)},
        '${esc(f.bio)}', ${f.rating || 5.0}, ${f.reviewsCount || 0}, ${f.completedGigs || 0},
        ${Boolean(f.verified)}, '${esc(f.city)}', ${f.lat ?? 'NULL'}, ${f.lng ?? 'NULL'}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        profession = EXCLUDED.profession, specialty = EXCLUDED.specialty,
        daily_rate_cents = EXCLUDED.daily_rate_cents, certifications = EXCLUDED.certifications,
        bio = EXCLUDED.bio, skills = EXCLUDED.skills, verified = EXCLUDED.verified;
    `);
  }

  for (const h of db.hirers || []) {
    await executeSql(`
      INSERT INTO hirers (user_id, practice_name, practice_type, registration_number, contact_person, city, address, staff_count)
      VALUES (
        '${esc(h.userId)}', '${esc(h.practiceName)}', '${esc(h.practiceType)}', '${esc(h.registrationNumber)}',
        '${esc(h.contactPerson)}', '${esc(h.city)}', '${esc(h.address)}', ${h.staffCount || 0}
      )
      ON CONFLICT (user_id) DO UPDATE SET
        practice_name = EXCLUDED.practice_name, practice_type = EXCLUDED.practice_type, address = EXCLUDED.address;
    `);
  }

  for (const b of db.bookings || []) {
    await executeSql(`
      INSERT INTO bookings (
        id, ref, hirer_id, freelancer_id, role_title, date_start, date_end, time_slot, days,
        rate_cents, service_fee_cents, total_cents, status, escrow_cents, fast_payout_fee_cents,
        location, city, distance_km, shift_type, notes, rating, review, feedback_by_pro,
        timeline, pre_shift_pack, time_tracking, messages, expenses, swap_request, ats_stage,
        accepted_at, completed_at, release_at, released_at, created_at
      )
      VALUES (
        '${esc(b.id)}', '${esc(b.ref)}', ${sqlStr(b.hirerId)}, ${sqlStr(b.freelancerId)}, '${esc(b.roleTitle)}',
        '${esc(b.dateStart)}', '${esc(b.dateEnd)}', '${esc(b.timeSlot)}', ${b.days || 1},
        ${b.rateCents || 0}, ${b.serviceFeeCents || 0}, ${b.totalCents || 0}, '${esc(b.status || 'requested')}',
        ${b.escrowCents || 0}, ${b.fastPayoutFeeCents || 0}, '${esc(b.location)}', '${esc(b.city)}',
        ${b.distanceKm ?? 'NULL'}, '${esc(b.shiftType)}', '${esc(b.notes)}', ${b.rating ?? 'NULL'}, ${sqlStr(b.review)},
        ${b.feedbackByPro ? sqlJson(b.feedbackByPro) : 'NULL'},
        ${sqlJsonArr(b.timeline)}, ${sqlJson(b.preShiftPack)}, ${sqlJson(b.timeTracking)},
        ${sqlJsonArr(b.messages)}, ${sqlJsonArr(b.expenses)}, ${b.swapRequest ? sqlJson(b.swapRequest) : 'NULL'},
        '${esc(b.atsStage || 'screening')}',
        ${sqlStr(b.acceptedAt)}, ${sqlStr(b.completedAt)}, ${sqlStr(b.releaseAt)}, ${sqlStr(b.releasedAt)},
        '${esc(b.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status, escrow_cents = EXCLUDED.escrow_cents,
        fast_payout_fee_cents = EXCLUDED.fast_payout_fee_cents,
        timeline = EXCLUDED.timeline, pre_shift_pack = EXCLUDED.pre_shift_pack,
        time_tracking = EXCLUDED.time_tracking, messages = EXCLUDED.messages,
        expenses = EXCLUDED.expenses, swap_request = EXCLUDED.swap_request,
        ats_stage = EXCLUDED.ats_stage, feedback_by_pro = EXCLUDED.feedback_by_pro;
    `);
  }

  for (const p of db.posts || []) {
    await executeSql(`
      INSERT INTO posts (id, hirer_id, title, profession, specialty, city, date_start, date_end, time_slot, rate_cents, notes, auto_schedule, status, created_at)
      VALUES (
        '${esc(p.id)}', ${sqlStr(p.hirerId)}, '${esc(p.title)}', '${esc(p.profession)}', '${esc(p.specialty)}',
        '${esc(p.city)}', '${esc(p.dateStart)}', '${esc(p.dateEnd)}', '${esc(p.timeSlot)}',
        ${p.rateCents || 0}, '${esc(p.notes)}', ${Boolean(p.autoSchedule)}, '${esc(p.status || 'open')}',
        '${esc(p.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status, notes = EXCLUDED.notes, auto_schedule = EXCLUDED.auto_schedule;
    `);
  }

  for (const t of db.transactions || []) {
    await executeSql(`
      INSERT INTO transactions (id, user_id, type, amount_cents, status, description, ref, booking_id, created_at)
      VALUES (
        '${esc(t.id)}', ${sqlStr(t.userId)}, '${esc(t.type)}', ${t.amountCents || 0},
        '${esc(t.status || 'complete')}', '${esc(t.description)}', '${esc(t.ref)}',
        ${sqlStr(t.bookingId)}, '${esc(t.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, amount_cents = EXCLUDED.amount_cents;
    `);
  }

  for (const [userId, methods] of Object.entries(db.paymentMethods || {})) {
    for (const m of methods || []) {
      await executeSql(`
        INSERT INTO payment_methods (id, user_id, type, label, expiry, primary_method)
        VALUES ('${esc(m.id)}', '${esc(userId)}', '${esc(m.type)}', '${esc(m.label)}', ${sqlStr(m.expiry)}, ${Boolean(m.primary)})
        ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label;
      `);
    }
  }

  for (const n of (db.notifications || []).slice(0, 100)) {
    await executeSql(`
      INSERT INTO notifications (id, user_id, type, title, body, read, booking_id, post_id, distance_km, rate_cents, city, profession, specialty, created_at)
      VALUES (
        '${esc(n.id)}', ${sqlStr(n.userId)}, '${esc(n.type)}', '${esc(n.title)}', '${esc(n.body)}',
        ${Boolean(n.read)}, ${sqlStr(n.bookingId)}, ${sqlStr(n.postId)}, ${n.distanceKm ?? 'NULL'},
        ${n.rateCents ?? 'NULL'}, ${sqlStr(n.city)}, ${sqlStr(n.profession)}, ${sqlStr(n.specialty)},
        '${esc(n.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO NOTHING;
    `);
  }

  for (const a of db.announcements || []) {
    await executeSql(`
      INSERT INTO announcements (id, title, body, category, kudos_to, kudos_user_id, pdf_url, author, created_at)
      VALUES (
        '${esc(a.id)}', '${esc(a.title)}', '${esc(a.body)}', '${esc(a.category || 'Announcement')}',
        ${sqlStr(a.kudosTo)}, ${sqlStr(a.kudosUserId)}, ${sqlStr(a.pdfUrl)}, '${esc(a.author)}',
        '${esc(a.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, body = EXCLUDED.body;
    `);
  }

  for (const c of db.campaigns || []) {
    await executeSql(`
      INSERT INTO campaigns (id, hirer_id, channel, target_city, target_profession, subject, message, recipient_count, sent_at)
      VALUES (
        '${esc(c.id)}', ${sqlStr(c.hirerId)}, '${esc(c.channel)}', '${esc(c.targetCity)}',
        '${esc(c.targetProfession)}', '${esc(c.subject)}', '${esc(c.message)}', ${c.recipientCount || 0},
        '${esc(c.sentAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO UPDATE SET recipient_count = EXCLUDED.recipient_count;
    `);
  }

  for (const l of db.demoLeads || []) {
    await executeSql(`
      INSERT INTO demo_leads (id, name, email, organization, staff_size, notes, created_at)
      VALUES (
        '${esc(l.id)}', '${esc(l.name)}', '${esc(l.email)}', '${esc(l.organization)}',
        '${esc(l.staffSize)}', '${esc(l.notes)}', '${esc(l.createdAt || new Date().toISOString())}'
      )
      ON CONFLICT (id) DO NOTHING;
    `);
  }

  if (db.integrations) {
    const i = db.integrations;
    await executeSql(`
      INSERT INTO integrations (id, white_label_name, app_tagline, primary_color, payroll_partner, api_key_masked, webhooks, updated_at)
      VALUES (
        'default', '${esc(i.whiteLabelName)}', '${esc(i.appTagline)}', '${esc(i.primaryColor)}',
        '${esc(i.payrollPartner)}', '${esc(i.apiKeyMasked)}', ${sqlJsonArr(i.webhooks)}, now()
      )
      ON CONFLICT (id) DO UPDATE SET
        white_label_name = EXCLUDED.white_label_name, app_tagline = EXCLUDED.app_tagline,
        primary_color = EXCLUDED.primary_color, payroll_partner = EXCLUDED.payroll_partner,
        webhooks = EXCLUDED.webhooks, updated_at = now();
    `);
  }

  console.log('✓ All tables and records successfully synced to Supabase PostgreSQL!');
}

main().catch((err) => {
  console.error('Migration failed:', err?.message || err);
  process.exit(1);
});
