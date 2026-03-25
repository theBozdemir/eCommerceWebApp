const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware');

const router = express.Router();

function getCart(req) {
  if (!req.session.cart) req.session.cart = {};
  return req.session.cart;
}

router.use(requireAuth);

router.get('/', async (req, res, next) => {
  const cart = getCart(req);
  const items = [];
  let subtotal = 0;
  try {
    for (const [pid, qty] of Object.entries(cart)) {
      const productId = Number(pid);
      const quantity = Number(qty);
      if (!Number.isInteger(productId) || quantity < 1) continue;
      const { rows } = await pool.query(
        `SELECT id, sku, name, price_cents, stock FROM products WHERE id = $1 AND active = 1`,
        [productId]
      );
      const p = rows[0];
      if (!p) continue;
      const line = quantity * p.price_cents;
      subtotal += line;
      items.push({
        productId: p.id,
        sku: p.sku,
        name: p.name,
        unitPriceCents: p.price_cents,
        quantity,
        lineTotalCents: line,
        stock: p.stock,
      });
    }
    res.json({ items, subtotalCents: subtotal });
  } catch (e) {
    next(e);
  }
});

router.put('/items', async (req, res, next) => {
  const { productId, quantity } = req.body || {};
  const pid = Number(productId);
  const q = Number(quantity);
  if (!Number.isInteger(pid) || pid < 1) {
    return res.status(400).json({ error: 'Invalid productId', code: 'VALIDATION' });
  }
  if (!Number.isInteger(q) || q < 0) {
    return res.status(400).json({ error: 'quantity must be a non-negative integer', code: 'VALIDATION' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, stock FROM products WHERE id = $1 AND active = 1`,
      [pid]
    );
    const p = rows[0];
    if (!p) {
      return res.status(404).json({ error: 'Product not found', code: 'NOT_FOUND' });
    }
    const cart = getCart(req);
    if (q === 0) {
      delete cart[String(pid)];
    } else {
      if (q > p.stock) {
        return res.status(400).json({ error: 'Insufficient stock', code: 'INSUFFICIENT_STOCK', stock: p.stock });
      }
      cart[String(pid)] = q;
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.post('/items', async (req, res, next) => {
  // "Create" semantics for cart items: add quantity to existing item (or create if missing).
  const { productId, quantity } = req.body || {};
  const pid = Number(productId);
  const addQty = Number(quantity);
  if (!Number.isInteger(pid) || pid < 1) {
    return res.status(400).json({ error: 'Invalid productId', code: 'VALIDATION' });
  }
  if (!Number.isInteger(addQty) || addQty < 1) {
    return res.status(400).json({ error: 'quantity must be an integer >= 1', code: 'VALIDATION' });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, stock FROM products WHERE id = $1 AND active = 1`,
      [pid]
    );
    const p = rows[0];
    if (!p) {
      return res.status(404).json({ error: 'Product not found', code: 'NOT_FOUND' });
    }

    const cart = getCart(req);
    const existingQty = cart[String(pid)] ? Number(cart[String(pid)]) : 0;
    const nextQty = existingQty + addQty;
    if (nextQty > p.stock) {
      return res.status(400).json({ error: 'Insufficient stock', code: 'INSUFFICIENT_STOCK', stock: p.stock });
    }
    cart[String(pid)] = nextQty;
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.delete('/items/:productId', (req, res) => {
  const pid = Number(req.params.productId);
  if (!Number.isInteger(pid) || pid < 1) {
    return res.status(400).json({ error: 'Invalid productId', code: 'VALIDATION' });
  }
  const cart = getCart(req);
  delete cart[String(pid)];
  res.json({ ok: true });
});

module.exports = router;
