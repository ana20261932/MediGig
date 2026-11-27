-- MediGig ZA — Full Schema & Feature Upgrade Migration (idempotent)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'freelancer',
  password_hash TEXT,
  city TEXT,
  wallet_cents BIGINT NOT NULL DEFAULT 0,
  initials TEXT,
  avatar_url TEXT,
  verified BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

CREATE TABLE IF NOT EXISTS freelancers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  profession TEXT,
  specialty TEXT,
  years_experience INT DEFAULT 0,
  daily_rate_cents BIGINT DEFAULT 150000,
  max_distance_km INT DEFAULT 50,
  available_dates JSONB DEFAULT '[]'::jsonb,
  skills JSONB DEFAULT '[]'::jsonb,
  education JSONB DEFAULT '[]'::jsonb,
  certifications JSONB DEFAULT '[]'::jsonb,
  bio TEXT,
  rating NUMERIC DEFAULT 5.0,
  reviews_count INT DEFAULT 0,
  completed_gigs INT DEFAULT 0,
  verified BOOLEAN DEFAULT false,
  city TEXT,
  lat NUMERIC,
  lng NUMERIC
);

CREATE TABLE IF NOT EXISTS hirers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  practice_name TEXT,
  practice_type TEXT,
  registration_number TEXT,
  contact_person TEXT,
  city TEXT,
  address TEXT,
  staff_count INT DEFAULT 0
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  ref TEXT,
  hirer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  freelancer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  role_title TEXT,
  date_start TEXT,
  date_end TEXT,
  time_slot TEXT,
  days INT DEFAULT 1,
  rate_cents BIGINT DEFAULT 0,
  service_fee_cents BIGINT DEFAULT 0,
  total_cents BIGINT DEFAULT 0,
  status TEXT DEFAULT 'requested',
  escrow_cents BIGINT DEFAULT 0,
  fast_payout_fee_cents BIGINT DEFAULT 0,
  location TEXT,
  city TEXT,
  distance_km NUMERIC,
  shift_type TEXT,
  notes TEXT,
  rating INT,
  review TEXT,
  feedback_by_pro JSONB,
  timeline JSONB DEFAULT '[]'::jsonb,
  pre_shift_pack JSONB DEFAULT '{}'::jsonb,
  time_tracking JSONB DEFAULT '{}'::jsonb,
  messages JSONB DEFAULT '[]'::jsonb,
  expenses JSONB DEFAULT '[]'::jsonb,
  swap_request JSONB,
  ats_stage TEXT DEFAULT 'screening',
  accepted_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  release_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS fast_payout_fee_cents BIGINT DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS feedback_by_pro JSONB;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pre_shift_pack JSONB DEFAULT '{}'::jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS time_tracking JSONB DEFAULT '{}'::jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS messages JSONB DEFAULT '[]'::jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS expenses JSONB DEFAULT '[]'::jsonb;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS swap_request JSONB;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS ats_stage TEXT DEFAULT 'screening';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS release_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  hirer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  title TEXT,
  profession TEXT,
  specialty TEXT,
  city TEXT,
  date_start TEXT,
  date_end TEXT,
  time_slot TEXT,
  rate_cents BIGINT DEFAULT 0,
  notes TEXT,
  auto_schedule BOOLEAN DEFAULT false,
  status TEXT DEFAULT 'open',
  created_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE posts ADD COLUMN IF NOT EXISTS auto_schedule BOOLEAN DEFAULT false;

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT,
  amount_cents BIGINT DEFAULT 0,
  status TEXT DEFAULT 'completed',
  description TEXT,
  ref TEXT,
  booking_id TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT,
  title TEXT,
  body TEXT,
  read BOOLEAN DEFAULT false,
  booking_id TEXT,
  post_id TEXT,
  distance_km NUMERIC,
  rate_cents BIGINT,
  city TEXT,
  profession TEXT,
  specialty TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  type TEXT,
  label TEXT,
  expiry TEXT,
  primary_method BOOLEAN DEFAULT false
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT DEFAULT 'Announcement',
  kudos_to TEXT,
  kudos_user_id TEXT,
  pdf_url TEXT,
  author TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  hirer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  channel TEXT,
  target_city TEXT,
  target_profession TEXT,
  subject TEXT,
  message TEXT,
  recipient_count INT DEFAULT 0,
  sent_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS demo_leads (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  organization TEXT,
  staff_size TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS integrations (
  id TEXT PRIMARY KEY DEFAULT 'default',
  white_label_name TEXT,
  app_tagline TEXT,
  primary_color TEXT,
  payroll_partner TEXT,
  api_key_masked TEXT,
  webhooks JSONB DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ DEFAULT now()
);

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE freelancers ENABLE ROW LEVEL SECURITY;
ALTER TABLE hirers ENABLE ROW LEVEL SECURITY;
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_methods ENABLE ROW LEVEL SECURITY;
ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE demo_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all for service_role and anon users" ON users;
CREATE POLICY "Allow all for service_role and anon users" ON users FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon freelancers" ON freelancers;
CREATE POLICY "Allow all for service_role and anon freelancers" ON freelancers FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon hirers" ON hirers;
CREATE POLICY "Allow all for service_role and anon hirers" ON hirers FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon bookings" ON bookings;
CREATE POLICY "Allow all for service_role and anon bookings" ON bookings FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon posts" ON posts;
CREATE POLICY "Allow all for service_role and anon posts" ON posts FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon transactions" ON transactions;
CREATE POLICY "Allow all for service_role and anon transactions" ON transactions FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon notifications" ON notifications;
CREATE POLICY "Allow all for service_role and anon notifications" ON notifications FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon payment_methods" ON payment_methods;
CREATE POLICY "Allow all for service_role and anon payment_methods" ON payment_methods FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon sessions" ON sessions;
CREATE POLICY "Allow all for service_role and anon sessions" ON sessions FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon announcements" ON announcements;
CREATE POLICY "Allow all for service_role and anon announcements" ON announcements FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon campaigns" ON campaigns;
CREATE POLICY "Allow all for service_role and anon campaigns" ON campaigns FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon demo_leads" ON demo_leads;
CREATE POLICY "Allow all for service_role and anon demo_leads" ON demo_leads FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow all for service_role and anon integrations" ON integrations;
CREATE POLICY "Allow all for service_role and anon integrations" ON integrations FOR ALL TO anon, authenticated, service_role USING (true) WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated, service_role;
