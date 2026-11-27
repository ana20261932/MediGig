import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

// Load .env if not already loaded into process.env
(function loadEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) return;
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    let val = m[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    process.env[key] = val;
  }
})();

export function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://kppytyiudsmrufsfndfs.supabase.co';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    '';
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false } });
}

export async function testSupabaseConnection() {
  try {
    const client = getSupabase();
    if (!client) return { ok: false, error: 'Supabase credentials not configured' };
    const { data, error } = await client.from('users').select('id, name, email').limit(3);
    if (error) throw error;
    return {
      ok: true,
      project: 'MediGig Database',
      url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || 'https://kppytyiudsmrufsfndfs.supabase.co',
      usersCount: data?.length || 0,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

/**
 * Background async sync of database records to Supabase PostgreSQL
 */
export async function syncDbToSupabase(db) {
  const client = getSupabase();
  if (!client) return;
  try {
    // 1. Sync users
    if (Array.isArray(db.users) && db.users.length) {
      const records = db.users.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone || null,
        role: u.role,
        password_hash: u.passwordHash,
        city: u.city,
        wallet_cents: u.walletCents || 0,
        initials: u.initials || null,
        avatar_url: u.avatarUrl || null,
        verified: Boolean(u.verified),
        created_at: u.createdAt || new Date().toISOString(),
      }));
      await client.from('users').upsert(records, { onConflict: 'id' });
    }

    // 2. Sync freelancers
    if (Array.isArray(db.freelancers) && db.freelancers.length) {
      const records = db.freelancers.map((f) => ({
        user_id: f.userId,
        profession: f.profession,
        specialty: f.specialty,
        years_experience: f.yearsExperience || 0,
        daily_rate_cents: f.dailyRateCents || 150000,
        max_distance_km: f.maxDistanceKm || 50,
        available_dates: f.availableDates || [],
        skills: f.skills || [],
        education: f.education || [],
        certifications: f.certifications || [],
        bio: f.bio || '',
        rating: f.rating || 5.0,
        reviews_count: f.reviewsCount || 0,
        completed_gigs: f.completedGigs || 0,
        verified: Boolean(f.verified),
        city: f.city || '',
        lat: f.lat || null,
        lng: f.lng || null,
      }));
      await client.from('freelancers').upsert(records, { onConflict: 'user_id' });
    }

    // 3. Sync hirers
    if (Array.isArray(db.hirers) && db.hirers.length) {
      const records = db.hirers.map((h) => ({
        user_id: h.userId,
        practice_name: h.practiceName || '',
        practice_type: h.practiceType || '',
        registration_number: h.registrationNumber || '',
        contact_person: h.contactPerson || '',
        city: h.city || '',
        address: h.address || '',
        staff_count: h.staffCount || 0,
      }));
      await client.from('hirers').upsert(records, { onConflict: 'user_id' });
    }

    // 4. Sync bookings (including orientation pack, GPS time tracking, messages, expenses, swaps, feedback & ATS stage)
    if (Array.isArray(db.bookings) && db.bookings.length) {
      const records = db.bookings.map((b) => ({
        id: b.id,
        ref: b.ref || '',
        hirer_id: b.hirerId || null,
        freelancer_id: b.freelancerId || null,
        role_title: b.roleTitle || '',
        date_start: b.dateStart || '',
        date_end: b.dateEnd || '',
        time_slot: b.timeSlot || '',
        days: b.days || 1,
        rate_cents: b.rateCents || 0,
        service_fee_cents: b.serviceFeeCents || 0,
        total_cents: b.totalCents || 0,
        status: b.status || 'requested',
        escrow_cents: b.escrowCents || 0,
        fast_payout_fee_cents: b.fastPayoutFeeCents || 0,
        location: b.location || '',
        city: b.city || '',
        distance_km: b.distanceKm || null,
        shift_type: b.shiftType || '',
        notes: b.notes || '',
        rating: b.rating || null,
        review: b.review || null,
        feedback_by_pro: b.feedbackByPro || null,
        timeline: b.timeline || [],
        pre_shift_pack: b.preShiftPack || {},
        time_tracking: b.timeTracking || {},
        messages: b.messages || [],
        expenses: b.expenses || [],
        swap_request: b.swapRequest || null,
        ats_stage: b.atsStage || 'screening',
        accepted_at: b.acceptedAt || null,
        completed_at: b.completedAt || null,
        release_at: b.releaseAt || null,
        released_at: b.releasedAt || null,
        created_at: b.createdAt || new Date().toISOString(),
      }));
      await client.from('bookings').upsert(records, { onConflict: 'id' });
    }

    // 5. Sync open shift posts
    if (Array.isArray(db.posts) && db.posts.length) {
      const records = db.posts.map((p) => ({
        id: p.id,
        hirer_id: p.hirerId || null,
        title: p.title || '',
        profession: p.profession || '',
        specialty: p.specialty || '',
        city: p.city || '',
        date_start: p.dateStart || '',
        date_end: p.dateEnd || '',
        time_slot: p.timeSlot || '',
        rate_cents: p.rateCents || 0,
        notes: p.notes || '',
        auto_schedule: Boolean(p.autoSchedule),
        status: p.status || 'open',
        created_at: p.createdAt || new Date().toISOString(),
      }));
      await client.from('posts').upsert(records, { onConflict: 'id' });
    }

    // 6. Sync wallet transactions
    if (Array.isArray(db.transactions) && db.transactions.length) {
      const records = db.transactions.map((t) => ({
        id: t.id,
        user_id: t.userId || null,
        type: t.type || '',
        amount_cents: t.amountCents || 0,
        status: t.status || 'complete',
        description: t.description || '',
        ref: t.ref || '',
        booking_id: t.bookingId || null,
        created_at: t.createdAt || new Date().toISOString(),
      }));
      await client.from('transactions').upsert(records, { onConflict: 'id' });
    }

    // 7. Sync notifications
    if (Array.isArray(db.notifications) && db.notifications.length) {
      const records = db.notifications.slice(0, 100).map((n) => ({
        id: n.id,
        user_id: n.userId || null,
        type: n.type || 'info',
        title: n.title || '',
        body: n.body || '',
        read: Boolean(n.read),
        booking_id: n.bookingId || null,
        post_id: n.postId || null,
        distance_km: n.distanceKm ?? null,
        rate_cents: n.rateCents ?? null,
        city: n.city || null,
        profession: n.profession || null,
        specialty: n.specialty || null,
        created_at: n.createdAt || new Date().toISOString(),
      }));
      await client.from('notifications').upsert(records, { onConflict: 'id' });
    }

    // 8. Sync payment methods
    if (db.paymentMethods && typeof db.paymentMethods === 'object') {
      const records = [];
      for (const [userId, methods] of Object.entries(db.paymentMethods)) {
        for (const m of methods || []) {
          records.push({
            id: m.id,
            user_id: userId,
            type: m.type || 'card',
            label: m.label || '',
            expiry: m.expiry || null,
            primary_method: Boolean(m.primary),
          });
        }
      }
      if (records.length) {
        await client.from('payment_methods').upsert(records, { onConflict: 'id' });
      }
    }

    // 9. Sync announcements & kudos
    if (Array.isArray(db.announcements) && db.announcements.length) {
      const records = db.announcements.map((a) => ({
        id: a.id,
        title: a.title || '',
        body: a.body || '',
        category: a.category || 'Announcement',
        kudos_to: a.kudosTo || null,
        kudos_user_id: a.kudosUserId || null,
        pdf_url: a.pdfUrl || null,
        author: a.author || '',
        created_at: a.createdAt || new Date().toISOString(),
      }));
      await client.from('announcements').upsert(records, { onConflict: 'id' });
    }

    // 10. Sync mass campaigns
    if (Array.isArray(db.campaigns) && db.campaigns.length) {
      const records = db.campaigns.map((c) => ({
        id: c.id,
        hirer_id: c.hirerId || null,
        channel: c.channel || '',
        target_city: c.targetCity || '',
        target_profession: c.targetProfession || '',
        subject: c.subject || '',
        message: c.message || '',
        recipient_count: c.recipientCount || 0,
        sent_at: c.sentAt || new Date().toISOString(),
      }));
      await client.from('campaigns').upsert(records, { onConflict: 'id' });
    }

    // 11. Sync demo leads
    if (Array.isArray(db.demoLeads) && db.demoLeads.length) {
      const records = db.demoLeads.map((l) => ({
        id: l.id,
        name: l.name || '',
        email: l.email || '',
        organization: l.organization || '',
        staff_size: l.staffSize || '',
        notes: l.notes || '',
        created_at: l.createdAt || new Date().toISOString(),
      }));
      await client.from('demo_leads').upsert(records, { onConflict: 'id' });
    }

    // 12. Sync white-label & webhook integrations config
    if (db.integrations) {
      await client.from('integrations').upsert([{
        id: 'default',
        white_label_name: db.integrations.whiteLabelName || '',
        app_tagline: db.integrations.appTagline || '',
        primary_color: db.integrations.primaryColor || '#0d9488',
        payroll_partner: db.integrations.payrollPartner || '',
        api_key_masked: db.integrations.apiKeyMasked || '',
        webhooks: db.integrations.webhooks || [],
        updated_at: new Date().toISOString(),
      }], { onConflict: 'id' });
    }
  } catch (err) {
    console.warn('[supabase sync error]:', err?.message || err);
  }
}

let lastHydratedAt = 0;
export async function hydrateFromSupabase(db, force = false) {
  const client = getSupabase();
  if (!client) return false;
  if (!force && Date.now() - lastHydratedAt < 5000) return false;
  lastHydratedAt = Date.now();
  try {
    const [uRes, fRes, hRes, pRes, bRes] = await Promise.all([
      client.from('users').select('*'),
      client.from('freelancers').select('*'),
      client.from('hirers').select('*'),
      client.from('posts').select('*'),
      client.from('bookings').select('*'),
    ]);

    if (Array.isArray(uRes.data) && uRes.data.length) {
      for (const r of uRes.data) {
        const mapped = {
          id: r.id,
          name: r.name,
          email: r.email,
          phone: r.phone || '',
          role: r.role || 'freelancer',
          passwordHash: r.password_hash || '',
          city: r.city || 'Johannesburg',
          walletCents: Number(r.wallet_cents || 0),
          initials: r.initials || '',
          avatarUrl: r.avatar_url || undefined,
          verified: Boolean(r.verified),
          createdAt: r.created_at || new Date().toISOString(),
        };
        const idx = db.users.findIndex((u) => u.id === mapped.id);
        if (idx >= 0) db.users[idx] = { ...db.users[idx], ...mapped };
        else db.users.push(mapped);
      }
    }

    if (Array.isArray(fRes.data) && fRes.data.length) {
      for (const r of fRes.data) {
        const mapped = {
          userId: r.user_id,
          profession: r.profession || 'General Practitioner',
          specialty: r.specialty || 'General Practice',
          yearsExperience: Number(r.years_experience || 0),
          dailyRateCents: Number(r.daily_rate_cents || 150000),
          maxDistanceKm: Number(r.max_distance_km || 50),
          availableDates: r.available_dates || [],
          skills: r.skills || [],
          education: r.education || [],
          certifications: r.certifications || [],
          bio: r.bio || '',
          rating: Number(r.rating || 5),
          reviewsCount: Number(r.reviews_count || 0),
          completedGigs: Number(r.completed_gigs || 0),
          verified: Boolean(r.verified),
          city: r.city || '',
          lat: r.lat ?? null,
          lng: r.lng ?? null,
        };
        const idx = db.freelancers.findIndex((f) => f.userId === mapped.userId);
        if (idx >= 0) db.freelancers[idx] = { ...db.freelancers[idx], ...mapped };
        else db.freelancers.push(mapped);
      }
    }

    if (Array.isArray(hRes.data) && hRes.data.length) {
      for (const r of hRes.data) {
        const mapped = {
          userId: r.user_id,
          practiceName: r.practice_name || '',
          practiceType: r.practice_type || '',
          registrationNumber: r.registration_number || '',
          contactPerson: r.contact_person || '',
          city: r.city || '',
          address: r.address || '',
          staffCount: Number(r.staff_count || 0),
        };
        const idx = db.hirers.findIndex((h) => h.userId === mapped.userId);
        if (idx >= 0) db.hirers[idx] = { ...db.hirers[idx], ...mapped };
        else db.hirers.push(mapped);
      }
    }

    if (Array.isArray(pRes.data) && pRes.data.length) {
      for (const r of pRes.data) {
        const mapped = {
          id: r.id,
          hirerId: r.hirer_id,
          title: r.title || '',
          profession: r.profession || '',
          specialty: r.specialty || '',
          city: r.city || '',
          dateStart: r.date_start || '',
          dateEnd: r.date_end || '',
          timeSlot: r.time_slot || '',
          rateCents: Number(r.rate_cents || 0),
          notes: r.notes || '',
          autoSchedule: Boolean(r.auto_schedule),
          status: r.status || 'open',
          createdAt: r.created_at || new Date().toISOString(),
        };
        const idx = db.posts.findIndex((p) => p.id === mapped.id);
        if (idx >= 0) db.posts[idx] = { ...db.posts[idx], ...mapped };
        else db.posts.push(mapped);
      }
    }

    if (Array.isArray(bRes.data) && bRes.data.length) {
      for (const r of bRes.data) {
        const mapped = {
          id: r.id,
          ref: r.ref || '',
          hirerId: r.hirer_id,
          freelancerId: r.freelancer_id,
          roleTitle: r.role_title || '',
          dateStart: r.date_start || '',
          dateEnd: r.date_end || '',
          timeSlot: r.time_slot || '',
          days: Number(r.days || 1),
          rateCents: Number(r.rate_cents || 0),
          serviceFeeCents: Number(r.service_fee_cents || 0),
          totalCents: Number(r.total_cents || 0),
          status: r.status || 'requested',
          escrowCents: Number(r.escrow_cents || 0),
          fastPayoutFeeCents: Number(r.fast_payout_fee_cents || 0),
          location: r.location || '',
          city: r.city || '',
          distanceKm: r.distance_km ?? null,
          shiftType: r.shift_type || '',
          notes: r.notes || '',
          rating: r.rating ?? null,
          review: r.review ?? null,
          feedbackByPro: r.feedback_by_pro || null,
          timeline: r.timeline || [],
          preShiftPack: r.pre_shift_pack || {},
          timeTracking: r.time_tracking || {},
          messages: r.messages || [],
          expenses: r.expenses || [],
          swapRequest: r.swap_request || null,
          atsStage: r.ats_stage || 'screening',
          acceptedAt: r.accepted_at || null,
          completedAt: r.completed_at || null,
          releaseAt: r.release_at || null,
          releasedAt: r.released_at || null,
          createdAt: r.created_at || new Date().toISOString(),
        };
        const idx = db.bookings.findIndex((b) => b.id === mapped.id);
        if (idx >= 0) db.bookings[idx] = { ...db.bookings[idx], ...mapped };
        else db.bookings.push(mapped);
      }
    }

    return true;
  } catch (err) {
    console.warn('[supabase hydrate error]:', err?.message || err);
    return false;
  }
}
