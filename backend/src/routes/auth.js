import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import * as db from '../db/database.js';
import { hashPassword, verifyPassword, signToken, requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.post('/register', (req, res) => {
  const { name, email, password, plan = 'free' } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ error: 'Name, email, and password are required' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db.getUserByEmail(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }
  const id = `usr_${uuidv4()}`;
  const passwordHash = hashPassword(password);
  db.createUser(id, name.trim(), normalizedEmail, passwordHash, plan);
  const user = { id, name: name.trim(), email: normalizedEmail, plan };
  const token = signToken(user);
  return res.status(201).json({ user, token });
});

router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }
  const normalizedEmail = String(email).trim().toLowerCase();
  const row = db.getUserByEmail(normalizedEmail);
  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const user = { id: row.id, name: row.name, email: row.email, plan: row.plan || 'free' };
  const token = signToken(user);
  return res.json({ user, token });
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

export default router;
