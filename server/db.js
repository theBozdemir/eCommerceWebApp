const { createPool } = require('./config/database');

const pool = createPool();

const PRODUCT_FIXTURES = [
  ['MBL-001', 'Apex One X', 'mobiles', '6.7-inch OLED, 256GB, 5G flagship phone', 79900, 25, '/images/mobile-apex-one-x.svg'],
  ['MBL-002', 'Nova Lite 5', 'mobiles', 'Affordable 5G smartphone with 5000mAh battery', 29900, 40, '/images/mobile-nova-lite-5.svg'],
  ['TV-001', 'Vision 55 QLED', 'tvs', '55-inch 4K QLED smart TV with HDR', 64900, 18, '/images/tv-vision-55-qled.svg'],
  ['TV-002', 'Cinema 65 OLED', 'tvs', '65-inch OLED TV with Dolby Atmos audio', 119900, 12, '/images/tv-cinema-65-oled.svg'],
  ['VAC-001', 'Cyclone Pro V10', 'vacuums', 'Cordless vacuum with HEPA filtration', 37900, 22, '/images/vacuum-cyclone-pro-v10.svg'],
  ['VAC-002', 'RoboClean S7', 'vacuums', 'Robot vacuum with lidar mapping and mop', 52900, 16, '/images/vacuum-roboclean-s7.svg'],
];

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      sku TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'general',
      image_url TEXT,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      public_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','shipped','cancelled')),
      total_cents INTEGER NOT NULL CHECK (total_cents >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id SERIAL PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
      line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0)
    );

    ALTER TABLE products ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'general';
    ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT;
    ALTER TABLE products ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

    CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
    CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
  `);
}

async function seed() {
  const bcrypt = require('bcryptjs');
  const hash = bcrypt.hashSync('TestPass123!', 10);

  await pool.query(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO NOTHING`,
    ['demo@test.local', hash, 'Demo User']
  );

  for (const p of PRODUCT_FIXTURES) {
    await pool.query(
      `INSERT INTO products (sku, name, category, description, price_cents, stock, image_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (sku) DO UPDATE
       SET name = EXCLUDED.name,
           category = EXCLUDED.category,
           description = EXCLUDED.description,
           price_cents = EXCLUDED.price_cents,
           stock = EXCLUDED.stock,
           image_url = EXCLUDED.image_url,
           active = 1`,
      p
    );
  }
}

async function initDb() {
  await migrate();
  await seed();
}

module.exports = { pool, initDb };
