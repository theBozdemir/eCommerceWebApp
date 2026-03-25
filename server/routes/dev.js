/**
 * Optional endpoints for DB/assertion practice (local dev).
 * Run the same SQL in psql or any PostgreSQL client using the same DATABASE_URL.
 */
const express = require('express');
const { pool } = require('../db');

const router = express.Router();

const COUNTABLE_TABLES = ['users', 'products', 'orders', 'order_items'];

router.get('/health', (req, res) => {
  res.json({ ok: true, service: 'practise-ecommerce' });
});

router.get('/endpoints', (req, res) => {
  res.json({
    auth: [
      'POST /api/auth/users',
      'GET /api/auth/users/:id (self)',
      'POST /api/auth/register',
      'POST /api/auth/login',
      'POST /api/auth/logout',
      'GET /api/auth/me',
      'PUT /api/auth/me',
      'DELETE /api/auth/me',
    ],
    products: [
      'GET /api/products',
      'GET /api/products?category=mobiles|tvs|vacuums',
      'GET /api/products/categories',
      'GET /api/products/:id',
      'POST /api/products',
      'PUT /api/products/:id',
      'DELETE /api/products/:id',
    ],
    orders: [
      'GET /api/orders',
      'GET /api/orders/:publicId',
      'POST /api/orders',
      'POST /api/orders/checkout',
      'POST /api/orders/:publicId/status',
      'PUT /api/orders/:publicId',
      'DELETE /api/orders/:publicId',
    ],
    cart: [
      'GET /api/cart',
      'POST /api/cart/items',
      'PUT /api/cart/items',
      'DELETE /api/cart/items/:productId',
    ],
  });
});

/** Row counts — compare with: SELECT COUNT(*) FROM orders; */
router.get('/db/summary', async (req, res, next) => {
  try {
    const counts = {};
    for (const t of COUNTABLE_TABLES) {
      const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM ${t}`);
      counts[t] = rows[0].c;
    }
    res.json({
      counts,
      hint: 'Validate with psql: SELECT COUNT(*) FROM orders;',
    });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
