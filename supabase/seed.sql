-- Seed default 3 organizations into the Central Database (each mapped to its own Supabase DB key)
INSERT INTO public.organizations (name, code, db_key, cover, color, status, established, description, email, phone, address, category, currency, tax, threshold)
VALUES
  (
    'Bead Charms',
    'BC-CNA',
    'bead',
    'https://images.unsplash.com/photo-1646070107254-3713cec279c1?auto=format&fit=crop&w=1600&h=600&q=80',
    'bead',
    'Active',
    'Jan 12, 2020',
    'Glass, seed beads, stone chips, occasional semi-bead and more.',
    'beadcharms@minilikha.com',
    '+63 912 111 222',
    'Makati City',
    'Crafts & Handmade',
    'PHP',
    '12',
    '10'
  ),
  (
    'Crochet Products',
    'CP-C09',
    'crochet',
    'https://images.unsplash.com/photo-1648005539099-709d5be525fb?auto=format&fit=crop&w=1600&h=600&q=80',
    'crochet',
    'Active',
    'Mar 5, 2020',
    'Hand-knit pouches, bags, customized crochet, festival items.',
    'crochet@minilikha.com',
    '+63 912 333 444',
    'Quezon City',
    'Crafts & Handmade',
    'PHP',
    '12',
    '10'
  ),
  (
    'Clay Figurines',
    'CF-K62',
    'clay',
    'https://images.unsplash.com/photo-1695747002599-14e31fb5f78d?auto=format&fit=crop&w=1600&h=600&q=80',
    'clay',
    'Active',
    'Jun 22, 2020',
    'Collectible miniature sculptures, baked polymer, hand-painted.',
    'clay@minilikha.com',
    '+63 912 555 666',
    'Pasig City',
    'Toys & Collectibles',
    'PHP',
    '12',
    '5'
  )
ON CONFLICT (name) DO NOTHING;

-- Seed default global settings
INSERT INTO minilikha_internal.app_settings (setting_key, theme_id, surface, business, preferences)
VALUES (
  'global',
  'blush',
  'solid',
  '{"company":"MiniLikha Handmade Crafts Inc.","tin":"123-456-789-000","bizEmail":"hello@minilikha.com","bizPhone":"+63 2 8123 4567","bizAddress":"Unit 4B, Salcedo Village, Makati City, Metro Manila 1227","invoicePrefix":"ML-INV-","taxRate":"12"}'::jsonb,
  '{"landing":"Dashboard","session":"30 minutes","timezone":"GMT+8 Manila","emailNotif":false,"lowStock":true}'::jsonb
)
ON CONFLICT (setting_key) DO NOTHING;
