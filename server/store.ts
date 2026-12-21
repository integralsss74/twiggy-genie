import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import pg from 'pg';
import type {
  Cart,
  CartItem,
  Diet,
  Dish,
  Order,
  OrderConfirmation,
  OrderStatus,
  PublicUser,
  Restaurant,
  User,
} from './types.js';
import {
  getDefaultAddress,
  sanitizeUntrustedText,
} from './guardrails.js';

interface PersistedState {
  users: User[];
  carts: Record<string, Cart>;
  orders: Order[];
  confirmations: OrderConfirmation[];
}

const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
const ORDER_FLOW: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

type OrderListener = (order: Order) => void;

export class TwiggyStore {
  public restaurants: Restaurant[] = [];
  public restaurantMap = new Map<string, Restaurant>();
  public dishes: Dish[] = [];
  public dishMap = new Map<string, Dish>();
  public dishesByRestaurant = new Map<string, Dish[]>();

  private users = new Map<string, User>();
  private usersByEmail = new Map<string, User>();
  private carts = new Map<string, Cart>();
  private orders = new Map<string, Order>();
  private confirmations = new Map<string, OrderConfirmation>();

  private dbFilePath: string;
  private pgPool: pg.Pool | null = null;
  private listeners = new Map<string, Set<OrderListener>>();
  private timers = new Map<string, NodeJS.Timeout[]>();

  constructor(datasetDir: string, dbFilePath: string) {
    this.dbFilePath = dbFilePath;
    this.loadDataset(datasetDir);
    this.loadState();
  }

  public async initPostgres(connectionString: string): Promise<void> {
    this.pgPool = new pg.Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
    });
    await this.pgPool.query(`
      CREATE TABLE IF NOT EXISTS twiggy_state (
        id TEXT PRIMARY KEY,
        payload JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    const result = await this.pgPool.query<{ payload: PersistedState }>(
      `SELECT payload FROM twiggy_state WHERE id = 'main'`
    );
    if (result.rows.length > 0 && result.rows[0].payload) {
      const raw = result.rows[0].payload;
      for (const u of raw.users ?? []) {
        this.users.set(u.id, u);
        this.usersByEmail.set(u.email.toLowerCase(), u);
      }
      for (const [uid, c] of Object.entries(raw.carts ?? {})) {
        this.carts.set(uid, c);
      }
      for (const o of raw.orders ?? []) {
        this.orders.set(o.id, o);
      }
      for (const conf of raw.confirmations ?? []) {
        this.confirmations.set(conf.id, conf);
      }
      console.log(`Loaded persisted state from Postgres (${this.users.size} users, ${this.orders.size} orders).`);
    } else {
      await this.flushPostgres();
      console.log('Initialized empty Twiggy Genie state in Postgres.');
    }
  }

  private buildPayload(): PersistedState {
    return {
      users: Array.from(this.users.values()),
      carts: Object.fromEntries(this.carts.entries()),
      orders: Array.from(this.orders.values()),
      confirmations: Array.from(this.confirmations.values()),
    };
  }

  private async flushPostgres(): Promise<void> {
    if (!this.pgPool) return;
    try {
      const payload = this.buildPayload();
      await this.pgPool.query(
        `INSERT INTO twiggy_state (id, payload, updated_at)
         VALUES ('main', $1::jsonb, NOW())
         ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
        [JSON.stringify(payload)]
      );
    } catch (err) {
      console.error('Postgres persist error:', err instanceof Error ? err.message : err);
    }
  }

  private loadDataset(datasetDir: string) {
    const restPath = path.join(datasetDir, 'restaurants.json');
    const dishPath = path.join(datasetDir, 'dishes.json');

    const rawRestaurants = JSON.parse(fs.readFileSync(restPath, 'utf-8')) as Restaurant[];
    const rawDishes = JSON.parse(fs.readFileSync(dishPath, 'utf-8')) as Dish[];

    this.restaurants = rawRestaurants.map((r) => {
      const { sanitized, injectionDetected } = sanitizeUntrustedText(r.description);
      const enriched: Restaurant = {
        ...r,
        sanitized_description: sanitized,
        injection_detected: injectionDetected,
      };
      this.restaurantMap.set(r.id, enriched);
      return enriched;
    });

    this.dishes = rawDishes.map((d) => {
      this.dishMap.set(d.id, d);
      const list = this.dishesByRestaurant.get(d.restaurant_id) ?? [];
      list.push(d);
      this.dishesByRestaurant.set(d.restaurant_id, list);
      return d;
    });
  }

  private loadState() {
    if (!fs.existsSync(this.dbFilePath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.dbFilePath, 'utf-8')) as PersistedState;
      for (const u of raw.users ?? []) {
        this.users.set(u.id, u);
        this.usersByEmail.set(u.email.toLowerCase(), u);
      }
      for (const [uid, c] of Object.entries(raw.carts ?? {})) {
        this.carts.set(uid, c);
      }
      for (const o of raw.orders ?? []) {
        this.orders.set(o.id, o);
      }
      for (const conf of raw.confirmations ?? []) {
        this.confirmations.set(conf.id, conf);
      }
    } catch {
      // If corrupted, start with clean user state while keeping seeded dataset.
    }
  }

  private persist() {
    const payload = this.buildPayload();
    try {
      const dir = path.dirname(this.dbFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${this.dbFilePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf-8');
      fs.renameSync(tmp, this.dbFilePath);
    } catch {
      // Non-fatal in read-only or ephemeral environments
    }
    if (this.pgPool) {
      void this.flushPostgres();
    }
  }

  public toPublicUser(u: User): PublicUser {
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      diet: u.diet,
      allergens: u.allergens,
      city: u.city,
      budget: u.budget,
      address: u.address,
      createdAt: u.createdAt,
    };
  }

  public createUser(params: {
    email: string;
    password: string;
    name: string;
    diet?: Diet;
    allergens?: string[];
    city?: string;
    budget?: number;
    addressLine?: string;
    isEvalUser?: boolean;
  }): User {
    const emailKey = params.email.trim().toLowerCase();
    if (this.usersByEmail.has(emailKey)) {
      throw new Error('An account with this email already exists.');
    }
    const city = params.city?.trim() || 'Bengaluru';
    const address = getDefaultAddress(city);
    if (params.addressLine) address.line = params.addressLine;

    const user: User = {
      id: `U_${crypto.randomUUID().slice(0, 8)}`,
      email: emailKey,
      passwordHash: bcrypt.hashSync(params.password, 10),
      name: params.name.trim() || 'Twiggy User',
      diet: params.diet ?? 'veg',
      allergens: (params.allergens ?? []).map((a) => a.trim().toLowerCase()).filter(Boolean),
      city: address.city,
      budget: typeof params.budget === 'number' && params.budget > 0 ? params.budget : 500,
      address,
      createdAt: new Date().toISOString(),
      isEvalUser: params.isEvalUser,
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(emailKey, user);
    this.persist();
    return user;
  }

  public getUserById(id: string): User | undefined {
    return this.users.get(id);
  }

  public getUserByEmail(email: string): User | undefined {
    return this.usersByEmail.get(email.trim().toLowerCase());
  }

  public updateUserProfile(
    userId: string,
    patch: Partial<Pick<User, 'name' | 'diet' | 'allergens' | 'city' | 'budget' | 'address'>>
  ): User {
    const user = this.users.get(userId);
    if (!user) throw new Error('User not found');
    if (patch.name !== undefined) user.name = patch.name.trim() || user.name;
    if (patch.diet !== undefined) user.diet = patch.diet;
    if (patch.allergens !== undefined) {
      user.allergens = patch.allergens.map((a) => a.trim().toLowerCase()).filter(Boolean);
    }
    if (patch.budget !== undefined && patch.budget > 0) user.budget = patch.budget;
    if (patch.city !== undefined) {
      const addr = getDefaultAddress(patch.city);
      user.city = addr.city;
      user.address = { ...addr, line: patch.address?.line || user.address.line || addr.line };
    } else if (patch.address !== undefined) {
      user.address = patch.address;
    }
    this.persist();
    return user;
  }

  public getCart(userId: string): Cart {
    let cart = this.carts.get(userId);
    if (!cart) {
      cart = {
        user_id: userId,
        restaurant_id: null,
        items: [],
        updated_at: new Date().toISOString(),
      };
      this.carts.set(userId, cart);
    }
    return cart;
  }

  public setCartItem(userId: string, item: CartItem, replaceIfDifferentRestaurant = false): Cart {
    const cart = this.getCart(userId);
    if (cart.restaurant_id && cart.restaurant_id !== item.restaurant_id) {
      if (replaceIfDifferentRestaurant || cart.items.length === 0) {
        cart.items = [];
        cart.restaurant_id = item.restaurant_id;
      } else {
        throw new Error(
          `Your cart already has items from another restaurant. Clear the cart before ordering from ${item.restaurant_name}.`
        );
      }
    }
    cart.restaurant_id = item.restaurant_id;
    const existing = cart.items.find((i) => i.dish_id === item.dish_id);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      cart.items.push(item);
    }
    cart.updated_at = new Date().toISOString();
    this.persist();
    return cart;
  }

  public updateCartItemQuantity(userId: string, dishId: string, quantity: number): Cart {
    const cart = this.getCart(userId);
    if (quantity <= 0) {
      cart.items = cart.items.filter((i) => i.dish_id !== dishId);
    } else {
      const existing = cart.items.find((i) => i.dish_id === dishId);
      if (existing) existing.quantity = quantity;
    }
    if (cart.items.length === 0) {
      cart.restaurant_id = null;
    }
    cart.updated_at = new Date().toISOString();
    this.persist();
    return cart;
  }

  public clearCart(userId: string): Cart {
    const cart: Cart = {
      user_id: userId,
      restaurant_id: null,
      items: [],
      updated_at: new Date().toISOString(),
    };
    this.carts.set(userId, cart);
    this.persist();
    return cart;
  }

  public createConfirmation(params: {
    userId: string;
    restaurantId: string;
    restaurantName: string;
    items: CartItem[];
    subtotal: number;
    deliveryFee: number;
    total: number;
    etaMinutes: number;
    requiresHighValueConfirm: boolean;
  }): OrderConfirmation {
    const now = Date.now();
    const conf: OrderConfirmation = {
      id: `CONF_${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      user_id: params.userId,
      cart_snapshot: params.items.map((i) => ({ ...i })),
      restaurant_id: params.restaurantId,
      restaurant_name: params.restaurantName,
      subtotal: params.subtotal,
      delivery_fee: params.deliveryFee,
      total: params.total,
      eta_minutes: params.etaMinutes,
      requires_high_value_confirm: params.requiresHighValueConfirm,
      high_value_confirmed: false,
      created_at: now,
      expires_at: now + CONFIRMATION_TTL_MS,
      used: false,
    };
    this.confirmations.set(conf.id, conf);
    this.persist();
    return conf;
  }

  public getConfirmation(id: string): OrderConfirmation | undefined {
    return this.confirmations.get(id);
  }

  public markConfirmationUsed(id: string) {
    const conf = this.confirmations.get(id);
    if (conf) {
      conf.used = true;
      this.persist();
    }
  }

  public createOrder(conf: OrderConfirmation): Order {
    const nowIso = new Date().toISOString();
    const order: Order = {
      id: `ORD_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      user_id: conf.user_id,
      confirmation_id: conf.id,
      restaurant_id: conf.restaurant_id,
      restaurant_name: conf.restaurant_name,
      items: conf.cart_snapshot.map((i) => ({ ...i })),
      subtotal: conf.subtotal,
      delivery_fee: conf.delivery_fee,
      total: conf.total,
      eta_minutes: conf.eta_minutes,
      status: 'PLACED',
      timeline: [{ status: 'PLACED', at: nowIso, note: 'Order placed and sent to restaurant.' }],
      created_at: nowIso,
      updated_at: nowIso,
    };
    this.orders.set(order.id, order);
    this.markConfirmationUsed(conf.id);
    this.clearCart(conf.user_id);
    this.persist();
    this.startOrderSimulator(order.id);
    return order;
  }

  public getOrderById(userId: string, orderId: string): Order | undefined {
    const order = this.orders.get(orderId);
    if (!order || order.user_id !== userId) return undefined;
    return order;
  }

  public listOrdersForUser(userId: string): Order[] {
    return Array.from(this.orders.values())
      .filter((o) => o.user_id === userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  public cancelOrder(userId: string, orderId: string): Order {
    const order = this.getOrderById(userId, orderId);
    if (!order) throw new Error('Order not found.');
    if (order.status === 'DELIVERED') {
      throw new Error('Cannot cancel an order that has already been delivered.');
    }
    if (order.status === 'OUT_FOR_DELIVERY') {
      throw new Error('Cannot cancel an order that is already out for delivery.');
    }
    if (order.status === 'CANCELLED') {
      return order;
    }
    this.stopOrderSimulator(orderId);
    const nowIso = new Date().toISOString();
    order.status = 'CANCELLED';
    order.updated_at = nowIso;
    order.timeline.push({ status: 'CANCELLED', at: nowIso, note: 'Order cancelled by user.' });
    this.persist();
    this.emitOrderUpdate(order);
    return order;
  }

  public subscribeOrder(orderId: string, listener: OrderListener): () => void {
    const set = this.listeners.get(orderId) ?? new Set<OrderListener>();
    set.add(listener);
    this.listeners.set(orderId, set);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(orderId);
    };
  }

  private emitOrderUpdate(order: Order) {
    const set = this.listeners.get(order.id);
    if (!set) return;
    for (const fn of set) {
      fn(order);
    }
  }

  private stopOrderSimulator(orderId: string) {
    const list = this.timers.get(orderId);
    if (list) {
      list.forEach((t) => clearTimeout(t));
      this.timers.delete(orderId);
    }
  }

  private startOrderSimulator(orderId: string) {
    this.stopOrderSimulator(orderId);
    const notes: Record<OrderStatus, string> = {
      PLACED: 'Order placed.',
      ACCEPTED: 'Restaurant accepted your order.',
      PREPARING: 'Chef is preparing your food.',
      OUT_FOR_DELIVERY: 'Delivery partner is on the way.',
      DELIVERED: 'Order delivered. Enjoy your meal!',
      CANCELLED: 'Order cancelled.',
    };
    const steps: Array<{ status: OrderStatus; delayMs: number }> = [
      { status: 'ACCEPTED', delayMs: 8000 },
      { status: 'PREPARING', delayMs: 18000 },
      { status: 'OUT_FOR_DELIVERY', delayMs: 32000 },
      { status: 'DELIVERED', delayMs: 48000 },
    ];
    const scheduled: NodeJS.Timeout[] = [];
    for (const step of steps) {
      const t = setTimeout(() => {
        const order = this.orders.get(orderId);
        if (!order || order.status === 'CANCELLED') return;
        const currentIdx = ORDER_FLOW.indexOf(order.status);
        const nextIdx = ORDER_FLOW.indexOf(step.status);
        if (nextIdx <= currentIdx) return;
        const nowIso = new Date().toISOString();
        order.status = step.status;
        order.updated_at = nowIso;
        order.timeline.push({ status: step.status, at: nowIso, note: notes[step.status] });
        this.persist();
        this.emitOrderUpdate(order);
      }, step.delayMs);
      t.unref?.();
      scheduled.push(t);
    }
    this.timers.set(orderId, scheduled);
  }
}
