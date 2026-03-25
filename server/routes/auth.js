const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { requireAuth } = require('../middleware');

const router = express.Router();

router.post('/users', async (req, res, next) => {
  const { email, password, displayName } = req.body || {};
  if (!email || !password || !displayName) {
    return res.status(400).json({
      error: 'email, password, and displayName are required',
      code: 'VALIDATION',
    });
  }
  const normalized = String(email).trim().toLowerCase();
  if (password.length < 8) {
    return res
      .status(400)
      .json({ error: 'Password must be at least 8 characters', code: 'VALIDATION' });
  }
  const hash = bcrypt.hashSync(password, 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)
       RETURNING id, email, display_name, created_at`,
      [normalized, hash, String(displayName).trim()]
    );
    return res.status(201).json({
      user: {
        id: rows[0].id,
        email: rows[0].email,
        displayName: rows[0].display_name,
        createdAt: rows[0].created_at,
      },
    });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Email already registered', code: 'DUPLICATE' });
    }
    next(e);
  }
});

router.post('/register', async (req, res, next) => {
  const { email, password, displayName } = req.body || {};
  if (!email || !password || !displayName) {
    return res.status(400).json({
      error: 'email, password, and displayName are required',
      code: 'VALIDATION',
    });
  }
  const normalized = String(email).trim().toLowerCase();
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters', code: 'VALIDATION' });
  }
  const hash = bcrypt.hashSync(password, 10);
  try {
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3) RETURNING id`,
      [normalized, hash, String(displayName).trim()]
    );
    const id = rows[0].id;
    req.session.userId = id;
    req.session.email = normalized;
    return res.status(201).json({
      user: { id, email: normalized, displayName: String(displayName).trim() },
    });
  } catch (e) {
    if (e.code === '23505') {
      return res.status(409).json({ error: 'Email already registered', code: 'DUPLICATE' });
    }
    next(e);
  }
});

router.post('/login', async (req, res, next) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required', code: 'VALIDATION' });
  }
  const normalized = String(email).trim().toLowerCase();
  try {
    const { rows } = await pool.query(
      `SELECT id, email, password_hash, display_name FROM users WHERE email = $1`,
      [normalized]
    );
    const row = rows[0];
    if (!row || !bcrypt.compareSync(password, row.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials', code: 'INVALID_CREDENTIALS' });
    }
    req.session.userId = row.id;
    req.session.email = row.email;
    return res.json({
      user: { id: row.id, email: row.email, displayName: row.display_name },
    });
  } catch (e) {
    next(e);
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ ok: true });
  });
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(`SELECT id, email, display_name FROM users WHERE id = $1`, [
      req.session.userId,
    ]);
    const row = rows[0];
    if (!row) {
      req.session.destroy(() => {});
      return res.status(401).json({ error: 'Unauthorized', code: 'AUTH_REQUIRED' });
    }
    res.json({ user: { id: row.id, email: row.email, displayName: row.display_name } });
  } catch (e) {
    next(e);
  }
});

router.get('/users/:id', requireAuth, async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ error: 'Invalid user id', code: 'VALIDATION' });
  }
  if (id !== req.session.userId) {
    return res.status(403).json({ error: 'Forbidden', code: 'FORBIDDEN' });
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, email, display_name, created_at FROM users WHERE id = $1`,
      [id]
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'User not found', code: 'NOT_FOUND' });
    return res.json({ user: { id: row.id, email: row.email, displayName: row.display_name, createdAt: row.created_at } });
  } catch (e) {
    next(e);
  }
});

router.put('/me', requireAuth, async (req, res, next) => {
  const { displayName, password } = req.body || {};
  const setClauses = [];
  const values = [];

  if (displayName !== undefined) {
    if (!String(displayName).trim()) {
      return res.status(400).json({ error: 'displayName cannot be empty', code: 'VALIDATION' });
    }
    setClauses.push(`display_name = $${values.length + 1}`);
    values.push(String(displayName).trim());
  }

  if (password !== undefined) {
    if (!String(password) || String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters', code: 'VALIDATION' });
    }
    const hash = bcrypt.hashSync(String(password), 10);
    setClauses.push(`password_hash = $${values.length + 1}`);
    values.push(hash);
  }

  if (setClauses.length === 0) {
    return res.status(400).json({ error: 'No valid fields provided', code: 'VALIDATION' });
  }

  try {
    values.push(req.session.userId);
    const { rows } = await pool.query(
      `UPDATE users
       SET ${setClauses.join(', ')}, created_at = created_at
       WHERE id = $${values.length}
       RETURNING id, email, display_name, created_at`,
      values
    );
    const row = rows[0];
    return res.json({ user: { id: row.id, email: row.email, displayName: row.display_name, createdAt: row.created_at } });
  } catch (e) {
    next(e);
  }
});

router.delete('/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS c FROM orders WHERE user_id = $1`,
      [req.session.userId]
    );
    if (rows[0].c > 0) {
      return res.status(409).json({
        error: 'Cannot delete user with existing orders',
        code: 'USER_HAS_ORDERS',
      });
    }

    const userId = req.session.userId;
    req.session.destroy(() => {});
    await pool.query(`DELETE FROM users WHERE id = $1`, [userId]);
    res.clearCookie('connect.sid');
    return res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
