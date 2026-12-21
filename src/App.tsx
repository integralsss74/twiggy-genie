import React, { useEffect, useRef, useState } from 'react';
import {
  Send,
  ShoppingBag,
  ShieldCheck,
  Sparkles,
  LogOut,
  Wrench,
  Clock,
  Trash2,
  MessageSquare,
  Flame,
  Star,
  Plus,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertTriangle,
  MapPin,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  UtensilsCrossed,
  ArrowLeft,
} from 'lucide-react';

type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

interface PublicUser {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
}

interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  duration_ms: number;
  blocked?: boolean;
}

interface RecommendedDish {
  dish_id: string;
  dish_name: string;
  restaurant_id: string;
  restaurant_name: string;
  cuisine: string;
  price: number;
  spice_level: number;
  eta_minutes: number;
  rating: number;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  traces?: ToolTrace[];
  recommendations?: RecommendedDish[];
}

interface CartItem {
  dish_id: string;
  name: string;
  unit_price: number;
  quantity: number;
  spice_level: number;
}

interface CartSummary {
  restaurant_name: string | null;
  items: CartItem[];
  item_count: number;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  exceeds_high_value_threshold: boolean;
  exceeds_user_budget?: boolean;
}

interface Order {
  id: string;
  restaurant_name: string;
  total: number;
  eta_minutes: number;
  status: string;
  timeline: Array<{ status: string; at: string; note: string }>;
}

interface RestaurantSummary {
  id: string;
  name: string;
  cuisine: string;
  rating: number;
  eta_minutes: number;
  price_band: number;
  matching_dish_count: number;
}

interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  price: number;
  spice_level: number;
  prep_minutes: number;
  rating: number;
  veg_type: string;
  jain_friendly: boolean;
}

const TOKEN_KEY = 'twiggy_token';
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const ORDER_STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
function getTimeOfDayPrompts(): string[] {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 11) {
    return ['dosa for breakfast?', 'light veg breakfast', 'something under 250', 'my usual', 'spicy food?'];
  }
  if (hour >= 11 && hour < 16) {
    return ['biryani for lunch?', 'spicy food?', 'order something under 300', 'my usual', 'something nice'];
  }
  if (hour >= 16 && hour < 19) {
    return ['pani puri or chaat?', 'kuch teekha', 'something under 200', 'my usual', 'help'];
  }
  return ['spicy dinner?', 'biryani under 300', 'kuch teekha', 'my usual', 'swap for something less spicy'];
}

const QUICK_PROMPTS = getTimeOfDayPrompts();

const DISH_IMAGES = [
  '/images/image_3.png', // Biryani
  '/images/image_4.png', // Paneer tikka bowl
  '/images/image_5.png', // Spicy noodles
  '/images/image_6.png', // Masala dosa
];

function getDishImage(dishName: string, cuisine: string, idx: number): string {
  const name = dishName.toLowerCase();
  if (/dosa|idli|vada|upma|sambar|uttapam/.test(name)) return '/images/image_6.png';
  if (/biryani|pulao|fried rice|rice/.test(name)) return '/images/image_3.png';
  if (/noodle|ramen|momos|soup/.test(name)) return '/images/image_5.png';
  if (/paneer|tikka|bowl|salad|curry|masala|chaat|pani puri|pav bhaji|manchurian/.test(name)) return '/images/image_4.png';
  const c = cuisine.toLowerCase();
  if (/south indian/.test(c)) return '/images/image_6.png';
  if (/biryani/.test(c)) return '/images/image_3.png';
  if (/chinese/.test(c)) return '/images/image_5.png';
  if (/healthy|street food|north indian/.test(c)) return '/images/image_4.png';
  return DISH_IMAGES[idx % DISH_IMAGES.length];
}

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          style={{
            background: '#f3ece4',
            color: '#1c1917',
            padding: '1px 5px',
            borderRadius: 5,
            fontSize: '0.84em',
            fontWeight: 600,
          }}
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderFormattedText(text: string) {
  const lines = text.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith('|') && line.endsWith('|') && i + 1 < lines.length && lines[i + 1].includes('---')) {
      const parseRow = (r: string) =>
        r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const headers = parseRow(line);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`t-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, ri) => (
                <tr key={ri}>
                  {row.map((cell, ci) => (
                    <td key={ci}>{renderInline(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    } else {
      blocks.push(
        <div key={`l-${i}`} style={{ minHeight: line === '' ? '0.6em' : undefined }}>
          {renderInline(lines[i])}
        </div>
      );
      i++;
    }
  }
  return blocks;
}

function ToolTraceDrawer({ traces }: { traces: ToolTrace[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="trace-drawer">
      <button type="button" className="trace-toggle" onClick={() => setOpen((o) => !o)}>
        <Wrench size={12} />
        MCP tool trace ({traces.length})
        {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
      </button>
      {open && (
        <div className="trace-panel">
          {traces.map((t, i) => (
            <details key={i} className="trace-item">
              <summary>
                <span>{t.tool}()</span>
                <span style={{ color: '#78716c', marginLeft: 'auto' }}>{t.duration_ms}ms</span>
                {t.blocked && (
                  <span style={{ color: '#b91c1c', fontWeight: 700 }}>BLOCKED</span>
                )}
              </summary>
              <pre>{JSON.stringify({ args: t.args, result: t.result }, null, 2)}</pre>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState('peanut');
  const [city, setCity] = useState('Bengaluru');
  const [budget, setBudget] = useState('500');
  const [authError, setAuthError] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Hi! Tell me what you are craving — ask for recommendations like **"spicy food?"** or tell me directly what to order. I protect your diet and allergens in code and always preview before placing an order.',
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceOut, setVoiceOut] = useState(false);
  const [cart, setCart] = useState<CartSummary | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeStreamOrderId, setActiveStreamOrderId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'chat' | 'menu'>('chat');
  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [selectedRest, setSelectedRest] = useState<RestaurantSummary | null>(null);
  const [menuDishes, setMenuDishes] = useState<MenuDish[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const authHeaders = (t = token): HeadersInit => ({
    'Content-Type': 'application/json',
    ...(t ? { Authorization: `Bearer ${t}` } : {}),
  });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (!token) return;
    (async () => {
      const res = await fetch('/api/profile', { headers: authHeaders(token) });
      if (!res.ok) {
        localStorage.removeItem(TOKEN_KEY);
        setToken(null);
        setUser(null);
        return;
      }
      const data = await res.json();
      setUser(data.user);
      const [cRes, oRes] = await Promise.all([
        fetch('/api/cart', { headers: authHeaders(token) }),
        fetch('/api/orders', { headers: authHeaders(token) }),
      ]);
      if (cRes.ok) setCart((await cRes.json()).cart);
      if (oRes.ok) setOrders((await oRes.json()).orders ?? []);
    })();
  }, [token]);

  useEffect(() => {
    if (!token || !activeStreamOrderId) return;
    const ctrl = new AbortController();
    fetch(`/api/orders/${activeStreamOrderId}/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    })
      .then(async (res) => {
        if (!res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() ?? '';
          for (const part of parts) {
            const line = part.trim();
            if (!line.startsWith('data:')) continue;
            const updated: Order = JSON.parse(line.slice(5).trim());
            setOrders((prev) => {
              const idx = prev.findIndex((o) => o.id === updated.id);
              if (idx === -1) return [updated, ...prev];
              const copy = [...prev];
              copy[idx] = updated;
              return copy;
            });
          }
        }
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [token, activeStreamOrderId]);

  const handleAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    const endpoint = authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const body =
      authMode === 'signup'
        ? {
            email,
            password,
            name: name || 'Twiggy User',
            diet,
            allergens: allergens.split(',').map((a) => a.trim()).filter(Boolean),
            city,
            budget: Number(budget) || 500,
          }
        : { email, password };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) {
      setAuthError(data.error || 'Authentication failed');
      return;
    }
    localStorage.setItem(TOKEN_KEY, data.token);
    setToken(data.token);
    setUser(data.user);
  };

  const sendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? input).trim();
    if (!text || !token || sending) return;
    setInput('');
    setSending(true);
    setMessages((prev) => [...prev, { id: String(Date.now()), role: 'user', content: text }]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          message: text,
          history: messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
        }),
      });
      const data = await res.json();
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-a`,
          role: 'assistant',
          content: data.reply || data.error || 'Something went wrong.',
          traces: data.traces ?? [],
          recommendations: data.recommendations ?? [],
        },
      ]);
      if (voiceOut && data.reply && 'speechSynthesis' in window) {
        const cleanSpeech = String(data.reply).replace(/[*_`#]/g, '').replace(/\n+/g, '. ');
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(cleanSpeech));
      }
      if (data.cart) setCart(data.cart);
      if (data.orders) {
        setOrders(data.orders);
        if (data.orders.length > 0) setActiveStreamOrderId(data.orders[0].id);
      }
    } finally {
      setSending(false);
    }
  };

  const toggleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Voice input is supported in Chrome / Edge browsers.');
      return;
    }
    const rec = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onstart: () => void;
      onend: () => void;
      onerror: () => void;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      start: () => void;
    };
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.onstart = () => setListening(true);
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    rec.onresult = (e) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setInput(transcript);
    };
    rec.start();
  };

  const openMenuTab = async () => {
    setActiveTab('menu');
    setSelectedRest(null);
    if (!token) return;
    setLoadingMenu(true);
    try {
      const res = await fetch('/api/restaurants?limit=20', { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setRestaurants(data.restaurants ?? []);
      }
    } finally {
      setLoadingMenu(false);
    }
  };

  const openRestaurantMenu = async (rest: RestaurantSummary) => {
    setSelectedRest(rest);
    setLoadingMenu(true);
    try {
      const res = await fetch(`/api/restaurants/${rest.id}/menu`, { headers: authHeaders() });
      if (res.ok) {
        const data = await res.json();
        setMenuDishes(data.dishes ?? []);
      }
    } finally {
      setLoadingMenu(false);
    }
  };

  const addDishDirectly = async (dish: MenuDish) => {
    const res = await fetch('/api/cart/items', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ dish_id: dish.id, quantity: 1, replace_cart: true }),
    });
    const data = await res.json();
    if (res.ok && data.cart) {
      setCart(data.cart);
    } else {
      alert(data.error || 'Could not add dish to cart.');
    }
  };

  const confirmAndPlaceCartOrder = async () => {
    if (!cart || !token || sending || cart.items.length === 0) return;
    if (cart.exceeds_user_budget) return;
    setSending(true);
    try {
      const prevRes = await fetch('/api/orders/preview', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ tip: 0 }),
      });
      const prevData = await prevRes.json();
      if (!prevRes.ok || !prevData.ok) {
        alert(prevData.error || 'Could not preview order.');
        return;
      }

      const placeRes = await fetch('/api/orders', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          confirmation_id: prevData.confirmation_id,
          high_value_confirmed: Boolean(prevData.requires_high_value_confirm),
        }),
      });
      const placeData = await placeRes.json();
      if (!placeRes.ok || !placeData.ok) {
        alert(placeData.error || 'Could not place order.');
        return;
      }

      const order: Order = placeData.order;
      setOrders((prev) => [order, ...prev]);
      setActiveStreamOrderId(order.id);
      setCart((await (await fetch('/api/cart', { headers: authHeaders() })).json()).cart);
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-order`,
          role: 'assistant',
          content: `Order **${order.id}** placed from **${order.restaurant_name}** for **₹${order.total}**! Estimated delivery in **${order.eta_minutes} min**. Tracking live updates now.`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const clearCart = async () => {
    const res = await fetch('/api/cart', { method: 'DELETE', headers: authHeaders() });
    if (res.ok) setCart((await res.json()).cart);
  };

  const cancelOrder = async (orderId: string) => {
    const res = await fetch(`/api/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: authHeaders(),
    });
    if (res.ok) {
      const data = await res.json();
      setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
    }
  };

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setCart(null);
    setOrders([]);
  };

  if (!user) {
    return (
      <main className="auth-page">
        <form className="auth-card" onSubmit={handleAuth}>
          <div className="brand-block">
            <div className="brand-icon">
              <Sparkles size={18} />
            </div>
            <div>
              <div className="brand-name">Twiggy Genie</div>
              <div className="brand-tagline">You crave. Genie delivers.</div>
            </div>
          </div>

          <h1>{authMode === 'signup' ? 'Create your account' : 'Welcome back'}</h1>
          <p style={{ color: 'var(--muted)', fontSize: '0.85rem', margin: '0 0 18px' }}>
            Dietary rules and allergen protection enforced on every MCP tool call.
          </p>

          {authMode === 'signup' && (
            <div className="field">
              <label htmlFor="auth-name">Full name</label>
              <input id="auth-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Maryam" required />
            </div>
          )}

          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
          </div>

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input id="auth-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Min 6 characters" required />
          </div>

          {authMode === 'signup' && (
            <>
              <div className="row-2">
                <div className="field">
                  <label htmlFor="auth-diet">Diet preference</label>
                  <select id="auth-diet" value={diet} onChange={(e) => setDiet(e.target.value as Diet)}>
                    <option value="veg">Vegetarian</option>
                    <option value="jain">Jain</option>
                    <option value="eggetarian">Eggetarian</option>
                    <option value="nonveg">Non-veg</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="auth-city">City</label>
                  <select id="auth-city" value={city} onChange={(e) => setCity(e.target.value)}>
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="row-2">
                <div className="field">
                  <label htmlFor="auth-allergens">Allergens</label>
                  <input id="auth-allergens" value={allergens} onChange={(e) => setAllergens(e.target.value)} placeholder="peanut, shellfish" />
                </div>
                <div className="field">
                  <label htmlFor="auth-budget">Default budget (₹)</label>
                  <input id="auth-budget" type="number" value={budget} onChange={(e) => setBudget(e.target.value)} />
                </div>
              </div>
            </>
          )}

          {authError && (
            <div className="warn-banner" style={{ marginBottom: 12, background: 'var(--red-soft)', borderColor: '#fecaca', color: 'var(--red)' }}>
              {authError}
            </div>
          )}

          <button className="btn btn-primary" style={{ width: '100%', padding: '11px' }} type="submit">
            {authMode === 'signup' ? 'Get started' : 'Sign in'}
          </button>

          <div style={{ marginTop: 14, textAlign: 'center', fontSize: '0.82rem', color: 'var(--muted)' }}>
            {authMode === 'signup' ? 'Already have an account?' : 'New to Twiggy Genie?'}{' '}
            <button
              type="button"
              onClick={() => setAuthMode(authMode === 'signup' ? 'login' : 'signup')}
              style={{ background: 'none', border: 'none', color: 'var(--accent)', fontWeight: 700, cursor: 'pointer', padding: 0 }}
            >
              {authMode === 'signup' ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      </main>
    );
  }

  return (
    <div className="shell">
      {/* Left Navigation Rail */}
      <aside className="nav-rail">
        <div className="brand-block">
          <div className="brand-icon">
            <Sparkles size={18} />
          </div>
          <div>
            <div className="brand-name">Twiggy Genie</div>
            <div className="brand-tagline">You crave. Genie delivers.</div>
          </div>
        </div>

        <nav className="nav-links">
          <button
            className={`nav-item ${activeTab === 'chat' ? 'active' : ''}`}
            type="button"
            onClick={() => setActiveTab('chat')}
          >
            <MessageSquare size={17} /> Genie Chat
          </button>
          <button
            className={`nav-item ${activeTab === 'menu' ? 'active' : ''}`}
            type="button"
            onClick={openMenuTab}
          >
            <UtensilsCrossed size={17} /> Menu
          </button>
          <button className="nav-item" type="button" onClick={() => { setActiveTab('chat'); sendMessage('spicy food?'); }}>
            <Flame size={17} /> Spicy Picks
          </button>
          <button className="nav-item" type="button" onClick={() => { setActiveTab('chat'); sendMessage('suggest something under 300'); }}>
            <Star size={17} /> Under ₹300
          </button>
        </nav>

        <div className="safety-card">
          <div className="safety-title">
            <ShieldCheck size={14} /> Safety Active
          </div>
          <div className="safety-pills">
            <span className="pill pill-safe">{user.diet}</span>
            <span className="pill">
              <MapPin size={11} /> {user.city}
            </span>
            <span className="pill">Budget ₹{user.budget}</span>
            {user.allergens.map((a) => (
              <span key={a} className="pill pill-warn">
                <AlertTriangle size={11} /> No {a}
              </span>
            ))}
          </div>
          <div style={{ fontSize: '0.71rem', color: 'var(--muted)' }}>
            Enforced in code on every <code>/mcp</code> tool call.
          </div>
        </div>

        <div className="nav-footer">
          <div className="user-meta">
            <div className="user-name">{user.name}</div>
            <div className="user-sub">{user.email}</div>
          </div>
          <button className="btn btn-icon" onClick={logout} title="Logout">
            <LogOut size={15} />
          </button>
        </div>
      </aside>

      {/* Center Panel: Genie Chat or Browse Menu */}
      <main className="center-pane">
        {activeTab === 'menu' ? (
          <>
            <header className="chat-header">
              <div className="chat-header-title">
                {selectedRest ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-icon"
                      onClick={() => setSelectedRest(null)}
                      title="Back to restaurants"
                    >
                      <ArrowLeft size={15} />
                    </button>
                    {selectedRest.name} · {selectedRest.cuisine}
                  </>
                ) : (
                  <>
                    <UtensilsCrossed size={16} color="#a53400" />
                    Restaurants in {user.city}
                  </>
                )}
              </div>
              <span className="pill pill-safe">{user.diet} safe</span>
            </header>

            <div className="messages">
              {loadingMenu ? (
                <div className="skeleton-card">
                  <div className="skeleton-line" style={{ width: '70%' }} />
                  <div className="skeleton-line" style={{ width: '45%' }} />
                </div>
              ) : !selectedRest ? (
                <div className="rec-grid" style={{ maxWidth: '100%' }}>
                  {restaurants.map((rest) => (
                    <div key={rest.id} className="rec-card">
                      <div className="rec-body">
                        <div className="rec-top">
                          <div className="rec-dish">{rest.name}</div>
                          <div className="rec-price">
                            <Star size={12} color="#9a5b00" /> {rest.rating}
                          </div>
                        </div>
                        <div className="rec-rest">{rest.cuisine}</div>
                        <div className="rec-meta">
                          <span><Clock size={11} /> {rest.eta_minutes}m</span>
                          <span>{rest.matching_dish_count} safe dishes</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: 'auto', width: '100%' }}
                          onClick={() => openRestaurantMenu(rest)}
                        >
                          View menu
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rec-grid" style={{ maxWidth: '100%' }}>
                  {menuDishes.map((dish, idx) => (
                    <div key={dish.id} className="rec-card">
                      <div className="rec-img-wrap">
                        <img
                          className="rec-img"
                          src={getDishImage(dish.name, selectedRest.cuisine, idx)}
                          alt={dish.name}
                          loading="lazy"
                        />
                      </div>
                      <div className="rec-body">
                        <div className="rec-top">
                          <div className="rec-dish">{dish.name}</div>
                          <div className="rec-price">₹{dish.price}</div>
                        </div>
                        <div className="rec-meta">
                          <span><Flame size={11} color="#a53400" /> {dish.spice_level}/5</span>
                          <span><Clock size={11} /> {dish.prep_minutes}m</span>
                          <span><Star size={11} color="#9a5b00" /> {dish.rating}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: 'auto', width: '100%' }}
                          onClick={() => addDishDirectly(dish)}
                        >
                          <Plus size={13} /> Add to cart
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        ) : (
        <>
        <header className="chat-header">
          <div className="chat-header-title">
            <span className="status-dot" />
            Genie Assistant
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setVoiceOut((v) => !v)}
              title="Toggle voice replies"
            >
              {voiceOut ? <Volume2 size={14} color="#a53400" /> : <VolumeX size={14} />}
              {voiceOut ? 'Voice On' : 'Voice Off'}
            </button>
            <span className="pill pill-accent">/mcp connected</span>
          </div>
        </header>

        <div className="messages">
          {messages.map((m) => (
            <div key={m.id} className={`msg-row msg-row-${m.role}`}>
              <div className="msg-bubble">{renderFormattedText(m.content)}</div>

              {m.recommendations && m.recommendations.length > 0 && (
                <div className="rec-grid">
                  {m.recommendations.map((r, idx) => (
                    <div key={r.dish_id} className="rec-card">
                      <div className="rec-img-wrap">
                        <img
                          className="rec-img"
                          src={getDishImage(r.dish_name, r.cuisine, idx)}
                          alt={r.dish_name}
                          loading="lazy"
                        />
                      </div>
                      <div className="rec-body">
                        <div className="rec-top">
                          <div className="rec-dish">{r.dish_name}</div>
                          <div className="rec-price">₹{r.price}</div>
                        </div>
                        <div className="rec-rest">
                          {r.restaurant_name} · {r.cuisine}
                        </div>
                        <div className="rec-meta">
                          <span><Flame size={11} color="#a53400" /> {r.spice_level}/5</span>
                          <span><Clock size={11} /> {r.eta_minutes}m</span>
                          <span><Star size={11} color="#9a5b00" /> {r.rating}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          style={{ marginTop: 'auto', width: '100%' }}
                          onClick={() => sendMessage(`order option ${idx + 1}`)}
                          disabled={sending}
                        >
                          <Plus size={13} /> Add to cart
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {m.traces && m.traces.length > 0 && <ToolTraceDrawer traces={m.traces} />}
            </div>
          ))}

          {sending && (
            <div className="msg-row msg-row-assistant">
              <div className="skeleton-card">
                <div className="skeleton-line" style={{ width: '75%' }} />
                <div className="skeleton-line" style={{ width: '50%' }} />
              </div>
            </div>
          )}
          <div ref={endRef} />
        </div>

        <div className="quick-prompts">
          {QUICK_PROMPTS.map((q) => (
            <button key={q} className="chip" onClick={() => sendMessage(q)}>
              {q}
            </button>
          ))}
        </div>

        <div className="composer-wrap">
          <div className="composer">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && sendMessage()}
              placeholder='Ask Genie: "spicy food?" or "kuch teekha"'
            />
            <button
              type="button"
              className="btn btn-icon"
              onClick={toggleVoiceInput}
              title="Voice input (en-IN)"
              style={listening ? { borderColor: '#a53400', color: '#a53400', background: '#fedbd0' } : undefined}
            >
              {listening ? <MicOff size={15} /> : <Mic size={15} />}
            </button>
            <button className="btn btn-primary" onClick={() => sendMessage()} disabled={sending}>
              <Send size={14} /> Send
            </button>
          </div>
        </div>
        </>
        )}
      </main>

      {/* Right Cart & Live Orders Panel */}
      <aside className="cart-pane">
        <div className="panel-card">
          <h3>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <ShoppingBag size={16} color="#ff6b35" /> Your Cart
            </span>
            {cart && cart.items.length > 0 && (
              <button className="btn btn-icon" onClick={clearCart} title="Clear cart">
                <Trash2 size={13} />
              </button>
            )}
          </h3>

          {!cart || cart.items.length === 0 ? (
            <div style={{ color: 'var(--muted)', fontSize: '0.83rem', lineHeight: 1.5 }}>
              Your cart is empty. Pick a dish from Genie’s recommendations to get started.
            </div>
          ) : (
            <>
              <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginBottom: 6 }}>
                {cart.restaurant_name} · ~{cart.eta_minutes} min ETA
              </div>
              {cart.items.map((item) => (
                <div key={item.dish_id} className="cart-item">
                  <div>
                    <strong>{item.quantity}×</strong> {item.name}
                  </div>
                  <strong>₹{item.unit_price * item.quantity}</strong>
                </div>
              ))}
              <div className="cart-totals">
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Subtotal</span>
                  <span>₹{cart.subtotal}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>Delivery fee</span>
                  <span>₹{cart.delivery_fee}</span>
                </div>
                <div className="cart-total-row">
                  <span>Total</span>
                  <span>₹{cart.total}</span>
                </div>
              </div>
              {cart.exceeds_user_budget && (
                <div className="warn-banner" style={{ background: 'var(--error-bg)', color: 'var(--error-text)' }}>
                  Exceeds your ₹{user.budget} budget — remove an item or ask Genie for a cheaper option.
                </div>
              )}
              {cart.exceeds_high_value_threshold && (
                <div className="warn-banner">
                  Above ₹2,000 — explicit confirmation required.
                </div>
              )}
              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 12 }}
                onClick={confirmAndPlaceCartOrder}
                disabled={sending || Boolean(cart.exceeds_user_budget)}
              >
                <CheckCircle2 size={15} />{' '}
                {cart.exceeds_user_budget
                  ? `Over budget (₹${cart.total} > ₹${user.budget})`
                  : `Confirm & Place Order (₹${cart.total})`}
              </button>
            </>
          )}
        </div>

        <div className="panel-card">
          <h3>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Clock size={16} color="#a53400" /> Active Orders
            </span>
          </h3>

          {(() => {
            const activeOrders = orders.filter(
              (o) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED'
            );
            const pastOrders = orders.filter(
              (o) => o.status === 'DELIVERED' || o.status === 'CANCELLED'
            );
            return (
              <>
                {activeOrders.length === 0 ? (
                  <div style={{ color: 'var(--muted)', fontSize: '0.82rem' }}>
                    No active orders right now.
                  </div>
                ) : (
                  activeOrders.map((o) => {
                    const stepIdx = ORDER_STEPS.indexOf(o.status);
                    return (
                      <div key={o.id} className="order-card">
                        <div className="order-head">
                          <strong>{o.id}</strong>
                          <span className="pill pill-accent">{o.status}</span>
                        </div>
                        <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
                          {o.restaurant_name} · ₹{o.total} · ETA {o.eta_minutes}m
                        </div>
                        <div className="progress-track">
                          {ORDER_STEPS.map((s, idx) => (
                            <div
                              key={s}
                              className={`progress-seg ${idx <= stepIdx ? 'done' : ''}`}
                            />
                          ))}
                        </div>
                        {o.status !== 'OUT_FOR_DELIVERY' && (
                          <button
                            className="btn btn-danger btn-sm"
                            style={{ marginTop: 6 }}
                            onClick={() => cancelOrder(o.id)}
                          >
                            Cancel order
                          </button>
                        )}
                      </div>
                    );
                  })
                )}

                {pastOrders.length > 0 && (
                  <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--border-subtle)' }}>
                    <div style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                      Past Orders ({pastOrders.length})
                    </div>
                    {pastOrders.slice(0, 3).map((o) => {
                      const isDelivered = o.status === 'DELIVERED';
                      return (
                        <div key={o.id} className="order-card" style={{ padding: 10 }}>
                          <div className="order-head" style={{ marginBottom: 2 }}>
                            <strong style={{ fontSize: '0.8rem' }}>{o.id}</strong>
                            <span className={`pill ${isDelivered ? 'pill-safe' : 'pill-warn'}`}>
                              {o.status}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--muted)' }}>
                            {o.restaurant_name} · ₹{o.total}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      </aside>
    </div>
  );
}
