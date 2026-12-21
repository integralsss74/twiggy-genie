import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { TwiggyStore } from './store.js';
import { requireAuth, signUserToken } from './auth.js';
import { handleMcpRequest } from './mcp.js';
import { createTwiggyTools } from './tools.js';
import { runGenieAgent, type AgentSessionState } from './agent.js';
import type { Diet, User } from './types.js';

const PORT = Number(process.env.PORT || 3000);
const DATASET_DIR = path.resolve(
  process.cwd(),
  process.env.DATASET_DIR || './1797832421911-twiggy_genie_v1/twiggy_genie_v1'
);
const DB_FILE_PATH = path.resolve(process.cwd(), './data/db.json');

const store = new TwiggyStore(DATASET_DIR, DB_FILE_PATH);
const tools = createTwiggyTools(store);

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// In-memory agent session state per user
const agentSessions = new Map<string, AgentSessionState>();

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'twiggy-genie',
    restaurants: store.restaurants.length,
    dishes: store.dishes.length,
    mcp_endpoint: '/mcp',
  });
});

/**
 * REQUIRED CONTRACT for automated tests:
 * POST /api/eval/token { diet, allergens, city, budget } -> { token }
 */
const evalTokenSchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
});

app.post('/api/eval/token', (req, res) => {
  const parsed = evalTokenSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile payload', details: parsed.error.flatten() });
    return;
  }
  const { diet, allergens, city, budget } = parsed.data;
  const email = `eval-${crypto.randomUUID().slice(0, 10)}@twiggy.test`;
  const user = store.createUser({
    email,
    password: crypto.randomUUID(),
    name: `Eval User (${diet})`,
    diet: diet as Diet,
    allergens,
    city,
    budget,
    isEvalUser: true,
  });
  const token = signUserToken(user);
  res.status(201).json({ token, user: store.toPublicUser(user) });
});

// Auth endpoints
const signupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  name: z.string().min(1).max(80),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  city: z.string().default('Bengaluru'),
  budget: z.number().positive().default(500),
  addressLine: z.string().optional(),
});

app.post('/api/auth/signup', (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid signup details', details: parsed.error.flatten() });
    return;
  }
  try {
    const user = store.createUser(parsed.data);
    const token = signUserToken(user);
    res.status(201).json({ token, user: store.toPublicUser(user) });
  } catch (err) {
    res.status(409).json({ error: err instanceof Error ? err.message : 'Signup failed' });
  }
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const user = store.getUserByEmail(email);
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = signUserToken(user);
  res.json({ token, user: store.toPublicUser(user) });
});

// Profile endpoints
app.get('/api/profile', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  res.json({ user: store.toPublicUser(user) });
});

const profilePatchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
  allergens: z.array(z.string()).optional(),
  city: z.string().optional(),
  budget: z.number().positive().optional(),
  addressLine: z.string().optional(),
});

app.put('/api/profile', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const parsed = profilePatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
    return;
  }
  const updated = store.updateUserProfile(user.id, {
    name: parsed.data.name,
    diet: parsed.data.diet,
    allergens: parsed.data.allergens,
    city: parsed.data.city,
    budget: parsed.data.budget,
    address: parsed.data.addressLine
      ? { ...user.address, line: parsed.data.addressLine }
      : undefined,
  });
  res.json({ user: store.toPublicUser(updated) });
});

// Commerce API (reusing shared tools)
app.get('/api/restaurants', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.search_restaurants(user, {
    query: req.query.query ? String(req.query.query) : undefined,
    city: req.query.city ? String(req.query.city) : undefined,
    cuisine: req.query.cuisine ? String(req.query.cuisine) : undefined,
    max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
    min_rating: req.query.min_rating ? Number(req.query.min_rating) : undefined,
    max_eta_minutes: req.query.max_eta_minutes ? Number(req.query.max_eta_minutes) : undefined,
    open_only: req.query.open_only === 'false' ? false : true,
    limit: req.query.limit ? Math.min(20, Number(req.query.limit)) : 12,
  });
  res.json(result);
});

app.get('/api/restaurants/:id/menu', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.get_menu(user, {
    restaurant_id: String(req.params.id),
    query: req.query.query ? String(req.query.query) : undefined,
    max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
    include_unsafe: req.query.include_unsafe === 'true',
  });
  if ('error' in result) {
    res.status(404).json(result);
    return;
  }
  res.json(result);
});

app.get('/api/cart', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  res.json(tools.view_cart(user));
});

app.post('/api/cart/items', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.add_to_cart(user, {
    dish_id: String(req.body?.dish_id ?? ''),
    quantity: Number(req.body?.quantity ?? 1),
    replace_cart: Boolean(req.body?.replace_cart),
  });
  res.status(result.ok ? 200 : 400).json(result);
});

app.patch('/api/cart/items/:dishId', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const quantity = Number(req.body?.quantity ?? 0);
  store.updateCartItemQuantity(user.id, String(req.params.dishId), quantity);
  res.json(tools.view_cart(user));
});

app.delete('/api/cart', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  store.clearCart(user.id);
  res.json(tools.view_cart(user));
});

app.post('/api/orders/preview', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.preview_order(user, { tip: Number(req.body?.tip ?? 0) });
  res.status(result.ok ? 200 : 400).json(result);
});

app.post('/api/orders', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.place_order(user, {
    confirmation_id: String(req.body?.confirmation_id ?? ''),
    high_value_confirmed: Boolean(req.body?.high_value_confirmed),
  });
  res.status(result.ok ? 201 : 400).json(result);
});

app.get('/api/orders', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  res.json({ orders: store.listOrdersForUser(user.id) });
});

app.get('/api/orders/:id', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.track_order(user, { order_id: String(req.params.id) });
  res.status(result.ok ? 200 : 404).json(result);
});

app.post('/api/orders/:id/cancel', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const result = tools.cancel_order(user, { order_id: String(req.params.id) });
  res.status(result.ok ? 200 : 400).json(result);
});

// Live order tracking via SSE (G3)
app.get('/api/orders/:id/stream', requireAuth(store), (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const orderId = String(req.params.id);
  const order = store.getOrderById(user.id, orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  res.write(`data: ${JSON.stringify(order)}\n\n`);
  const unsubscribe = store.subscribeOrder(orderId, (updated) => {
    res.write(`data: ${JSON.stringify(updated)}\n\n`);
  });

  req.on('close', () => {
    unsubscribe();
    res.end();
  });
});

// Genie Agent Chat endpoint (G1: returns tool-call traces + reply)
app.post('/api/chat', requireAuth(store), async (req, res) => {
  const user = (req as express.Request & { user: User }).user;
  const message = String(req.body?.message ?? '').trim();
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  if (!message) {
    res.status(400).json({ error: 'Message is required.' });
    return;
  }

  const prevState = agentSessions.get(user.id) ?? {};
  const result = await runGenieAgent({
    store,
    user,
    message,
    history,
    state: prevState,
  });
  agentSessions.set(user.id, result.state);

  res.json({
    intent: result.intent,
    reply: result.reply,
    traces: result.traces,
    recommendations: result.recommendations ?? [],
    needs_confirmation: Boolean(result.needsConfirmation),
    asked_clarifying_question: Boolean(result.askedClarifyingQuestion),
    cart: tools.view_cart(user).cart,
    orders: store.listOrdersForUser(user.id),
  });
});

// Remote Streamable HTTP MCP server at /mcp
app.all('/mcp', handleMcpRequest(store));

// Serve built React app in production
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/mcp')) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

async function start() {
  if (process.env.DATABASE_URL) {
    try {
      await store.initPostgres(process.env.DATABASE_URL);
    } catch (err) {
      console.error('Failed to connect to Postgres, falling back to local JSON store:', err);
    }
  }
  app.listen(PORT, () => {
    console.log(`Twiggy Genie server listening on http://localhost:${PORT}`);
    console.log(`Seeded ${store.restaurants.length} restaurants and ${store.dishes.length} dishes.`);
    console.log(`MCP endpoint ready at http://localhost:${PORT}/mcp`);
  });
}

void start();
