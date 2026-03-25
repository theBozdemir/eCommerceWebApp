const crypto = require('crypto');
const express = require('express');
const { pool } = require('../db');
const { requireAuth } = require('../middleware');

const router = express.Router();
const ALLOWED_STATUSES = ['pending', 'paid', 'shipped', 'cancelled'];

function getCart(req) {
  if (!req.session.cart) req.session.cart = {};
  return req.session.cart;
}

async function transitionOrderStatus(client, { userId, publicId, targetStatus }) {
  const { rows: orderRows } = await client.query(
    `SELECT id, public_id, status, total_cents, updated_at
     FROM orders
     WHERE public_id = $1 AND user_id = $2`,
    [publicId, userId]
  );
  const order = orderRows[0];
  if (!order) {
    const err = new Error('Order not found');
    err.httpStatus = 404;
    err.body = { error: 'Order not found', code: 'NOT_FOUND' };
    throw err;
  }

  const current = order.status;
  if (current === targetStatus) return order;

  // Prevent editing final states in this practice app.
  if (['shipped', 'cancelled'].includes(current)) {
    const err = new Error('Order is not editable');
    err.httpStatus = 409;
    err.body = { error: 'Order cannot be modified from current status', code: 'INVALID_STATUS_TRANSITION' };
    throw err;
  }

  if (targetStatus === 'pending') {
    const err = new Error('Cannot transition back to pending');
    err.httpStatus = 409;
    err.body = { error: 'Invalid status transition', code: 'INVALID_STATUS_TRANSITION' };
    throw err;
  }

  const { rows: items } = await client.query(
    `SELECT product_id, quantity
     FROM order_items
     WHERE order_id = $1`,
    [order.id]
  );

  // Handle stock changes only on paid <-> cancelled transitions.
  if (current === 'pending' && targetStatus === 'paid') {
    for (const it of items) {
      const { rows: pRows } = await client.query(
        `SELECT id, stock FROM products WHERE id = $1`,
        [it.product_id]
      );
      const p = pRows[0];
      if (!p) {
        const err = new Error('Product missing');
        err.httpStatus = 404;
        err.body = { error: 'Product not found', code: 'NOT_FOUND' };
        throw err;
      }
      if (it.quantity > p.stock) {
        const err = new Error('Insufficient stock');
        err.httpStatus = 400;
        err.body = { error: 'Insufficient stock', code: 'INSUFFICIENT_STOCK', productId: p.id, stock: p.stock };
        throw err;
      }
    }
    for (const it of items) {
      await client.query(`UPDATE products SET stock = stock - $1 WHERE id = $2`, [it.quantity, it.product_id]);
    }
  } else if (current === 'paid' && targetStatus === 'cancelled') {
    for (const it of items) {
      await client.query(`UPDATE products SET stock = stock + $1 WHERE id = $2`, [it.quantity, it.product_id]);
    }
  } else if (current === 'paid' && targetStatus === 'shipped') {
    // shipped has no stock change in this demo app
  } else if (current === 'pending' && targetStatus === 'cancelled') {
    // cancelling pending does not restore stock because pending orders never decremented
  } else {
    const err = new Error('Invalid status transition');
    err.httpStatus = 409;
    err.body = { error: 'Invalid status transition', code: 'INVALID_STATUS_TRANSITION' };
    throw err;
  }

  await client.query(`UPDATE orders SET status = $1, updated_at = now() WHERE id = $2`, [targetStatus, order.id]);

  const { rows: updatedRows } = await client.query(
    `SELECT id, public_id, status, total_cents, updated_at FROM orders WHERE id = $1`,
    [order.id]
  );
  return updatedRows[0];
}

router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, public_id, status, total_cents, created_at FROM orders WHERE user_id = $1 ORDER BY id DESC`,
      [req.session.userId]
    );
    res.json({ orders: rows });
  } catch (e) {
    next(e);
  }
});

router.get('/:publicId', async (req, res, next) => {
  const { publicId } = req.params;
  try {
    const { rows: orderRows } = await pool.query(
      `SELECT * FROM orders WHERE public_id = $1 AND user_id = $2`,
      [publicId, req.session.userId]
    );
    const order = orderRows[0];
    if (!order) {
      return res.status(404).json({ error: 'Order not found', code: 'NOT_FOUND' });
    }
    const { rows: items } = await pool.query(
      `SELECT oi.product_id, oi.quantity, oi.unit_price_cents, oi.line_total_cents,
              p.sku, p.name
       FROM order_items oi
       JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1`,
      [order.id]
    );
    res.json({ order, items });
  } catch (e) {
    next(e);
  }
});

router.post('/checkout', async (req, res, next) => {
  const cart = getCart(req);
  const lines = [];
  let total = 0;
  try {
    for (const [pidStr, qty] of Object.entries(cart)) {
      const productId = Number(pidStr);
      const quantity = Number(qty);
      if (!Number.isInteger(productId) || quantity < 1) continue;
      const { rows } = await pool.query(
        `SELECT id, sku, name, price_cents, stock FROM products WHERE id = $1 AND active = 1`,
        [productId]
      );
      const p = rows[0];
      if (!p) continue;
      if (quantity > p.stock) {
        return res.status(400).json({
          error: `Insufficient stock for ${p.sku}`,
          code: 'INSUFFICIENT_STOCK',
          productId: p.id,
          stock: p.stock,
        });
      }
      const lineTotal = quantity * p.price_cents;
      total += lineTotal;
      lines.push({ product: p, quantity, lineTotal });
    }
    if (lines.length === 0) {
      return res.status(400).json({ error: 'Cart is empty', code: 'EMPTY_CART' });
    }

    const publicId = crypto.randomUUID();
    const userId = req.session.userId;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: ins } = await client.query(
        `INSERT INTO orders (public_id, user_id, status, total_cents) VALUES ($1, $2, 'paid', $3) RETURNING id`,
        [publicId, userId, total]
      );
      const orderId = ins[0].id;
      for (const line of lines) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, line_total_cents)
           VALUES ($1, $2, $3, $4, $5)`,
          [orderId, line.product.id, line.quantity, line.product.price_cents, line.lineTotal]
        );
        await client.query(`UPDATE products SET stock = stock - $1 WHERE id = $2`, [
          line.quantity,
          line.product.id,
        ]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      return res.status(500).json({ error: 'Checkout failed', code: 'CHECKOUT_FAILED' });
    } finally {
      client.release();
    }

    req.session.cart = {};
    const { rows } = await pool.query(`SELECT * FROM orders WHERE public_id = $1`, [publicId]);
    const order = rows[0];
    res.status(201).json({
      order: { publicId: order.public_id, totalCents: order.total_cents, status: order.status },
    });
  } catch (e) {
    next(e);
  }
});

router.post('/', async (req, res, next) => {
  const { items, status = 'paid' } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'items is required and must be a non-empty array', code: 'VALIDATION' });
  }
  if (!ALLOWED_STATUSES.includes(status)) {
    return res.status(400).json({ error: 'Invalid status', code: 'VALIDATION' });
  }
  const shouldDecrementStock = status === 'paid';

  try {
    const normalizedLines = [];
    let total = 0;

    for (const item of items) {
      const productId = Number(item?.productId);
      const quantity = Number(item?.quantity);
      if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1) {
        return res.status(400).json({
          error: 'Each item needs integer productId and quantity > 0',
          code: 'VALIDATION',
        });
      }
      const { rows } = await pool.query(
        `SELECT id, sku, name, price_cents, stock FROM products WHERE id = $1 AND active = 1`,
        [productId]
      );
      const p = rows[0];
      if (!p) {
        return res.status(404).json({ error: `Product ${productId} not found`, code: 'NOT_FOUND' });
      }
      if (shouldDecrementStock && quantity > p.stock) {
        return res.status(400).json({
          error: `Insufficient stock for ${p.sku}`,
          code: 'INSUFFICIENT_STOCK',
          productId: p.id,
          stock: p.stock,
        });
      }
      const lineTotal = quantity * p.price_cents;
      total += lineTotal;
      normalizedLines.push({ product: p, quantity, lineTotal });
    }

    const publicId = crypto.randomUUID();
    const userId = req.session.userId;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: orderRows } = await client.query(
        `INSERT INTO orders (public_id, user_id, status, total_cents)
         VALUES ($1, $2, $3, $4)
         RETURNING id, public_id, status, total_cents, created_at`,
        [publicId, userId, status, total]
      );
      const order = orderRows[0];
      for (const line of normalizedLines) {
        await client.query(
          `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, line_total_cents)
           VALUES ($1, $2, $3, $4, $5)`,
          [order.id, line.product.id, line.quantity, line.product.price_cents, line.lineTotal]
        );
        if (shouldDecrementStock) {
          await client.query(`UPDATE products SET stock = stock - $1 WHERE id = $2`, [
            line.quantity,
            line.product.id,
          ]);
        }
      }
      await client.query('COMMIT');
      return res.status(201).json({
        order: {
          publicId: order.public_id,
          status: order.status,
          totalCents: order.total_cents,
          createdAt: order.created_at,
        },
      });
    } catch (e) {
      await client.query('ROLLBACK');
      return res.status(500).json({ error: 'Order creation failed', code: 'ORDER_CREATE_FAILED' });
    } finally {
      client.release();
    }
  } catch (e) {
    next(e);
  }
});

router.post('/:publicId/status', async (req, res, next) => {
  const { publicId } = req.params;
  const { status } = req.body || {};
  const normalizedStatus = String(status || '').trim().toLowerCase();
  if (!ALLOWED_STATUSES.includes(normalizedStatus)) {
    return res.status(400).json({ error: 'Invalid status', code: 'VALIDATION' });
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await transitionOrderStatus(client, {
      userId: req.session.userId,
      publicId,
      targetStatus: normalizedStatus,
    });
    await client.query('COMMIT');
    return res.json({
      order: {
        id: row.id,
        publicId: row.public_id,
        status: row.status,
        totalCents: row.total_cents,
        updatedAt: row.updated_at,
      },
    });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.httpStatus && e.body) {
      return res.status(e.httpStatus).json(e.body);
    }
    next(e);
  } finally {
    client.release();
  }
});

router.put('/:publicId', async (req, res, next) => {
  // Alias for status updates: PUT /api/orders/:publicId { "status": "paid|shipped|cancelled|pending" }
  const { publicId } = req.params;
  const { status } = req.body || {};
  const normalizedStatus = String(status || '').trim().toLowerCase();
  if (!ALLOWED_STATUSES.includes(normalizedStatus)) {
    return res.status(400).json({ error: 'Invalid status', code: 'VALIDATION' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await transitionOrderStatus(client, {
      userId: req.session.userId,
      publicId,
      targetStatus: normalizedStatus,
    });
    await client.query('COMMIT');
    return res.json({
      order: {
        id: row.id,
        publicId: row.public_id,
        status: row.status,
        totalCents: row.total_cents,
        updatedAt: row.updated_at,
      },
    });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.httpStatus && e.body) {
      return res.status(e.httpStatus).json(e.body);
    }
    next(e);
  } finally {
    client.release();
  }
});

router.delete('/:publicId', async (req, res, next) => {
  // "Delete" semantics for this demo: cancel order + restock if it was paid.
  const { publicId } = req.params;
  const normalizedStatus = 'cancelled';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const row = await transitionOrderStatus(client, {
      userId: req.session.userId,
      publicId,
      targetStatus: normalizedStatus,
    });
    await client.query('COMMIT');
    return res.json({
      order: {
        id: row.id,
        publicId: row.public_id,
        status: row.status,
        totalCents: row.total_cents,
        updatedAt: row.updated_at,
      },
    });
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.httpStatus && e.body) {
      return res.status(e.httpStatus).json(e.body);
    }
    next(e);
  } finally {
    client.release();
  }
});

module.exports = router;
