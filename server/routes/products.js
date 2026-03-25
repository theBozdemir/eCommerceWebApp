const express = require('express');
const { pool } = require('../db');

const router = express.Router();
const PAGE_CATEGORIES = ['mobiles', 'tvs', 'vacuums'];
const VALID_CATEGORIES = ['general', ...PAGE_CATEGORIES];

router.get('/categories', (req, res) => {
  res.json({ categories: PAGE_CATEGORIES });
});

router.post('/', async (req, res, next) => {
  const {
    sku,
    name,
    category,
    description = '',
    imageUrl = null,
    priceCents,
    stock = 0,
    active = 1,
  } = req.body || {};

  if (!sku || !name || !category || priceCents === undefined || stock === undefined) {
    return res.status(400).json({
      error: 'sku, name, category, priceCents, and stock are required',
      code: 'VALIDATION',
    });
  }
  const normalizedCategory = String(category).trim().toLowerCase();
  if (!VALID_CATEGORIES.includes(normalizedCategory)) {
    return res.status(400).json({
      error: 'Invalid category. Use general, mobiles, tvs, or vacuums',
      code: 'VALIDATION',
    });
  }
  const parsedPrice = Number(priceCents);
  const parsedStock = Number(stock);
  const parsedActive = Number(active);
  if (!Number.isInteger(parsedPrice) || parsedPrice < 0) {
    return res.status(400).json({ error: 'priceCents must be a non-negative integer', code: 'VALIDATION' });
  }
  if (!Number.isInteger(parsedStock) || parsedStock < 0) {
    return res.status(400).json({ error: 'stock must be a non-negative integer', code: 'VALIDATION' });
  }
  if (![0, 1].includes(parsedActive)) {
    return res.status(400).json({ error: 'active must be 0 or 1', code: 'VALIDATION' });
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO products (sku, name, category, description, image_url, price_cents, stock, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, sku, name, category, description, image_url, price_cents, stock, active`,
      [
        String(sku).trim(),
        String(name).trim(),
        normalizedCategory,
        String(description),
        imageUrl ? String(imageUrl) : null,
        parsedPrice,
        parsedStock,
        parsedActive,
      ]
    );
    return res.status(201).json({ product: rows[0] });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'SKU already exists', code: 'DUPLICATE' });
    }
    next(e);
  }
});

router.get('/', async (req, res, next) => {
  const requestedCategory = req.query.category ? String(req.query.category).toLowerCase() : null;
  const includeInactive = String(req.query.includeInactive || '').toLowerCase() === 'true';
  if (requestedCategory && !VALID_CATEGORIES.includes(requestedCategory)) {
    return res.status(400).json({
      error: 'Invalid category. Use general, mobiles, tvs, or vacuums',
      code: 'VALIDATION',
    });
  }

  try {
    const activeSql = includeInactive ? '' : 'AND active = 1';
    if (requestedCategory) {
      const { rows } = await pool.query(
        `SELECT id, sku, name, category, description, image_url, price_cents, stock
         FROM products
         WHERE 1=1 ${activeSql} AND category = $1
         ORDER BY id`,
        [requestedCategory]
      );
      return res.json({ products: rows, category: requestedCategory });
    }

    const { rows } = await pool.query(
      `SELECT id, sku, name, category, description, image_url, price_cents, stock
       FROM products
       WHERE 1=1 ${activeSql}
       ORDER BY id`
    );
    return res.json({ products: rows });
  } catch (e) {
    next(e);
  }
});

router.get('/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid product id', code: 'VALIDATION' });
  }
  try {
    const includeInactive = String(req.query.includeInactive || '').toLowerCase() === 'true';
    const { rows } = await pool.query(
      `SELECT id, sku, name, category, description, image_url, price_cents, stock
       FROM products
       WHERE id = $1 ${includeInactive ? '' : 'AND active = 1'}`,
      [id]
    );
    const row = rows[0];
    if (!row) {
      return res.status(404).json({ error: 'Product not found', code: 'NOT_FOUND' });
    }
    res.json({ product: row });
  } catch (e) {
    next(e);
  }
});

router.put('/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid product id', code: 'VALIDATION' });
  }

  const body = req.body || {};
  const allowedKeys = {
    sku: 'sku',
    name: 'name',
    category: 'category',
    description: 'description',
    imageUrl: 'image_url',
    image_url: 'image_url',
    priceCents: 'price_cents',
    price_cents: 'price_cents',
    stock: 'stock',
    active: 'active',
  };

  const setClauses = [];
  const values = [];

  const pushSet = (column, value) => {
    values.push(value);
    setClauses.push(`${column} = $${values.length}`);
  };

  if (body.sku !== undefined) pushSet('sku', String(body.sku).trim());
  if (body.name !== undefined) pushSet('name', String(body.name).trim());
  if (body.category !== undefined) {
    const c = String(body.category).trim().toLowerCase();
    if (!VALID_CATEGORIES.includes(c)) {
      return res.status(400).json({ error: 'Invalid category', code: 'VALIDATION' });
    }
    pushSet('category', c);
  }
  if (body.description !== undefined) pushSet('description', String(body.description));
  if (body.imageUrl !== undefined) pushSet('image_url', body.imageUrl ? String(body.imageUrl) : null);
  if (body.image_url !== undefined) pushSet('image_url', body.image_url ? String(body.image_url) : null);
  if (body.priceCents !== undefined) {
    const v = Number(body.priceCents);
    if (!Number.isInteger(v) || v < 0) {
      return res.status(400).json({ error: 'priceCents must be a non-negative integer', code: 'VALIDATION' });
    }
    pushSet('price_cents', v);
  }
  if (body.price_cents !== undefined) {
    const v = Number(body.price_cents);
    if (!Number.isInteger(v) || v < 0) {
      return res.status(400).json({ error: 'price_cents must be a non-negative integer', code: 'VALIDATION' });
    }
    pushSet('price_cents', v);
  }
  if (body.stock !== undefined) {
    const v = Number(body.stock);
    if (!Number.isInteger(v) || v < 0) {
      return res.status(400).json({ error: 'stock must be a non-negative integer', code: 'VALIDATION' });
    }
    pushSet('stock', v);
  }
  if (body.active !== undefined) {
    const v = Number(body.active);
    if (![0, 1].includes(v)) {
      return res.status(400).json({ error: 'active must be 0 or 1', code: 'VALIDATION' });
    }
    pushSet('active', v);
  }

  if (setClauses.length === 0) {
    return res.status(400).json({ error: 'No valid fields provided for update', code: 'VALIDATION' });
  }

  const sql = `
    UPDATE products
    SET ${setClauses.join(', ')}, updated_at = now()
    WHERE id = $${values.length + 1}
    RETURNING id, sku, name, category, description, image_url, price_cents, stock, active
  `;

  try {
    const { rows } = await pool.query(sql, [...values, id]);
    if (!rows[0]) return res.status(404).json({ error: 'Product not found', code: 'NOT_FOUND' });
    return res.json({ product: rows[0] });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'SKU already exists', code: 'DUPLICATE' });
    }
    next(e);
  }
});

router.delete('/:id', async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid product id', code: 'VALIDATION' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE products SET active = 0, updated_at = now() WHERE id = $1
       RETURNING id, sku, active`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Product not found', code: 'NOT_FOUND' });
    return res.json({ ok: true, product: rows[0] });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
