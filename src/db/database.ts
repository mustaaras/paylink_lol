import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Listing, Bid, ClickEvent, LeaderboardStats, Category } from '../types/index.js';

const dbPath = process.env.DATABASE_PATH || './data/buylink.db';
const resolvedDbPath = path.resolve(process.cwd(), dbPath);

// Ensure data directory exists
const dbDir = path.dirname(resolvedDbPath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new Database(resolvedDbPath);

// Enable WAL (Write-Ahead Logging) mode and foreign keys for high performance concurrency
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS listings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      tagline TEXT NOT NULL,
      buy_url TEXT NOT NULL,
      image_url TEXT,
      price_tag TEXT,             -- e.g. "$29", "$49/mo", "$1,200"
      category TEXT NOT NULL,     -- 'saas', 'domain', 'digital', 'service', 'other'
      bid_amount REAL NOT NULL DEFAULT 0,   -- Cumulative USD amount paid
      rank INTEGER DEFAULT 0,
      clicks_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_listings_rank ON listings(rank);
    CREATE INDEX IF NOT EXISTS idx_listings_category ON listings(category);
    CREATE INDEX IF NOT EXISTS idx_listings_bid_amount ON listings(bid_amount DESC);

    CREATE TABLE IF NOT EXISTS bids (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL,
      stripe_session_id TEXT UNIQUE,
      amount REAL NOT NULL,
      bidder_email TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(listing_id) REFERENCES listings(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_bids_listing_id ON bids(listing_id);

    CREATE TABLE IF NOT EXISTS click_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      listing_id TEXT NOT NULL,
      referrer TEXT,
      ip_hash TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(listing_id) REFERENCES listings(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_click_events_listing_id ON click_events(listing_id);

    CREATE TABLE IF NOT EXISTS site_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ip_hash TEXT,
      user_agent TEXT,
      lat REAL,
      lng REAL,
      city TEXT,
      country TEXT,
      country_code TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_site_visits_ip ON site_visits(ip_hash);
    CREATE INDEX IF NOT EXISTS idx_site_visits_created ON site_visits(created_at);
  `);

  // Safe schema migrations for existing databases
  try { db.exec('ALTER TABLE site_visits ADD COLUMN lat REAL'); } catch {}
  try { db.exec('ALTER TABLE site_visits ADD COLUMN lng REAL'); } catch {}
  try { db.exec('ALTER TABLE site_visits ADD COLUMN city TEXT'); } catch {}
  try { db.exec('ALTER TABLE site_visits ADD COLUMN country TEXT'); } catch {}
  try { db.exec('ALTER TABLE site_visits ADD COLUMN country_code TEXT'); } catch {}

  // Seed initial viral sample items if database is empty
  seedIfEmpty();
}

function seedIfEmpty() {
  // Auto-backfill official domain logos for any listings missing image_url
  try {
    const allListings = db.prepare('SELECT id, buy_url, image_url FROM listings').all() as { id: string; buy_url: string; image_url: string | null }[];
    for (const l of allListings) {
      if (!l.image_url || l.image_url.trim() === '') {
        try {
          const u = new URL(l.buy_url.startsWith('http') ? l.buy_url : 'https://' + l.buy_url);
          const faviconUrl = `https://www.google.com/s2/favicons?domain=${u.hostname}&sz=128`;
          db.prepare('UPDATE listings SET image_url = ? WHERE id = ?').run(faviconUrl, l.id);
        } catch {}
      }
    }
  } catch (err) {
    console.warn('Could not backfill logos:', err);
  }

  // Automatically clean up old mock seed and test items
  db.exec(`
    DELETE FROM bids WHERE listing_id IN (
      SELECT id FROM listings WHERE title LIKE '%SuperMicro%' OR title LIKE '%PromptMatrix%' OR title LIKE '%API Booster%' OR title LIKE '%CheckoutFast%' OR title LIKE '%Solopreneur OS%' OR title LIKE '%SaaS UX Conversion%' OR title LIKE '%BentoGrid%'
    );
    DELETE FROM click_events WHERE listing_id IN (
      SELECT id FROM listings WHERE title LIKE '%SuperMicro%' OR title LIKE '%PromptMatrix%' OR title LIKE '%API Booster%' OR title LIKE '%CheckoutFast%' OR title LIKE '%Solopreneur OS%' OR title LIKE '%SaaS UX Conversion%' OR title LIKE '%BentoGrid%'
    );
    DELETE FROM listings WHERE title LIKE '%SuperMicro%' OR title LIKE '%PromptMatrix%' OR title LIKE '%API Booster%' OR title LIKE '%CheckoutFast%' OR title LIKE '%Solopreneur OS%' OR title LIKE '%SaaS UX Conversion%' OR title LIKE '%BentoGrid%';
  `);

  const fakeSeedIds = ['list_promptbase_ai', 'list_domain_checkout', 'list_notion_bundle', 'list_design_audit', 'list_tailwind_ui'];
  const placeholders = fakeSeedIds.map(() => '?').join(',');
  db.prepare(`DELETE FROM bids WHERE listing_id IN (${placeholders})`).run(...fakeSeedIds);
  db.prepare(`DELETE FROM click_events WHERE listing_id IN (${placeholders})`).run(...fakeSeedIds);
  db.prepare(`DELETE FROM listings WHERE id IN (${placeholders})`).run(...fakeSeedIds);

  // If domainliq doesn't exist, create it with $10 bid
  const domainliqRow = db.prepare("SELECT id FROM listings WHERE buy_url LIKE '%domainliq.com%' OR title LIKE '%DomainLiq%'").get() as { id: string } | undefined;
  
  if (!domainliqRow) {
    db.prepare(`
      INSERT INTO listings (id, title, tagline, buy_url, image_url, price_tag, category, bid_amount, clicks_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'list_domainliq',
      'DomainLiq | Domain Liquidation Marketplace — Singles from $19 & Bulk Portfolios',
      'Direct domain liquidation marketplace for single domains starting at $19 and wholesale bulk bundles. Features verified DNS ownership, Stripe & USDC buyer protection, and instant transfer.',
      'https://domainliq.com',
      'https://domainliq.com/apple-touch-icon.png',
      'From $19',
      'domains-assets',
      10.00,
      0
    );

    db.prepare(`
      INSERT INTO bids (id, listing_id, amount, bidder_email)
      VALUES (?, ?, ?, ?)
    `).run(
      'bid_domainliq_seed',
      'list_domainliq',
      10.00,
      'support@domainliq.com'
    );
  } else {
    // Migrate stale $59 data or generic favicon only, without overwriting future refreshes
    db.prepare(`
      UPDATE listings 
      SET title = 'DomainLiq | Domain Liquidation Marketplace — Singles from $19 & Bulk Portfolios', 
          tagline = 'Direct domain liquidation marketplace for single domains starting at $19 and wholesale bulk bundles. Features verified DNS ownership, Stripe & USDC buyer protection, and instant transfer.', 
          image_url = 'https://domainliq.com/apple-touch-icon.png',
          price_tag = 'From $19', 
          category = 'domains-assets' 
      WHERE id = ?
        AND (
          title LIKE '%$59%'
          OR tagline LIKE '%$59%'
          OR price_tag = '$59 flat'
          OR image_url IS NULL
          OR image_url LIKE '%google.com/s2/favicons%'
        )
    `).run(domainliqRow.id);
  }

  // Ensure paylink.lol exists with $1 bid
  const paylinkRow = db.prepare("SELECT id FROM listings WHERE buy_url LIKE '%paylink.lol%' OR title LIKE '%paylink%'").get() as { id: string } | undefined;
  
  if (!paylinkRow) {
    db.prepare(`
      INSERT INTO listings (id, title, tagline, buy_url, image_url, price_tag, category, bid_amount, clicks_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'list_paylink',
      'paylink.lol — Attention Market & Real-time Leaderboard',
      'Share your link for free. Pay to rank higher & get discovered on the real-time attention leaderboard.',
      'https://paylink.lol',
      'https://paylink.lol/favicon.svg',
      '$1 bid',
      'leaderboards',
      1.00,
      0
    );

    db.prepare(`
      INSERT INTO bids (id, listing_id, amount, bidder_email)
      VALUES (?, ?, ?, ?)
    `).run(
      'bid_paylink_seed',
      'list_paylink',
      1.00,
      'hello@paylink.lol'
    );
  } else {
    const existingPaylinkBid = db.prepare('SELECT id FROM bids WHERE listing_id = ?').get(paylinkRow.id);
    if (!existingPaylinkBid) {
      db.prepare(`
        INSERT INTO bids (id, listing_id, amount, bidder_email)
        VALUES (?, ?, ?, ?)
      `).run(
        'bid_paylink_seed',
        paylinkRow.id,
        1.00,
        'hello@paylink.lol'
      );
    }
  }

  // Ensure outbound.ing exists at Rank #1 with $11 bid
  const outboundRow = db.prepare("SELECT id FROM listings WHERE buy_url LIKE '%outbound.ing%' OR title LIKE '%outbound.ing%'").get() as { id: string } | undefined;

  if (!outboundRow) {
    db.prepare(`
      INSERT INTO listings (id, title, tagline, buy_url, image_url, price_tag, category, bid_amount, clicks_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'list_outbound_ing',
      'outbound.ing — Autonomous Domain Outbound on Autopilot',
      'Autonomous domain outbound software. Discover real end-user buyers, verify emails & send 1-to-1 outreach with 0% sales commission.',
      'https://outbound.ing',
      'https://outbound.ing/apple-touch-icon.png',
      null,
      'sales-leads',
      11.00,
      0
    );

    db.prepare(`
      INSERT INTO bids (id, listing_id, amount, bidder_email)
      VALUES (?, ?, ?, ?)
    `).run(
      'bid_outbound_ing_seed',
      'list_outbound_ing',
      11.00,
      'support@outbound.ing'
    );
  } else {
    const existingOutboundBid = db.prepare('SELECT id FROM bids WHERE listing_id = ?').get(outboundRow.id);
    if (!existingOutboundBid) {
      db.prepare(`
        INSERT INTO bids (id, listing_id, amount, bidder_email)
        VALUES (?, ?, ?, ?)
      `).run(
        'bid_outbound_ing_seed',
        outboundRow.id,
        11.00,
        'support@outbound.ing'
      );
    }
  }

  recalculateRanks();
}

/**
 * Recalculate ranks across all listings based on cumulative bid amount DESC, created_at ASC
 */
export function recalculateRanks(): void {
  const updateStmt = db.prepare(`
    WITH ranked AS (
      SELECT id, ROW_NUMBER() OVER (ORDER BY bid_amount DESC, created_at ASC) as new_rank
      FROM listings
    )
    UPDATE listings
    SET rank = (SELECT new_rank FROM ranked WHERE ranked.id = listings.id)
  `);

  updateStmt.run();
}
