# Twiggy Genie — Order Food From Any AI Assistant Over MCP

**Tagline:** *You crave. Genie delivers.*

- **Live App:** https://twiggy-genie-b8sd.onrender.com
- **MCP Endpoint:** `https://twiggy-genie-b8sd.onrender.com/mcp`
- **GitHub Repo:** https://github.com/integralsss74/twiggy-genie
- - **Dataset link:** https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip 

Twiggy Genie is a full-stack food-ordering platform built for **India AI Open, Round 2 — AI Engineer (Build)**. It includes a Commerce API (seeded with all 120 restaurants and 3,000 dishes), a remote Streamable HTTP MCP server (`/mcp`), and a 3-panel React AI chat app powered by **Groq (`openai/gpt-oss-120b`)** with a safe deterministic fallback and **Neon Postgres** persistence.

---

## How to Run Locally

```bash
npm install
cp .env.example .env
npm run build
npm start
```

Open `http://localhost:3000`.

---

## How to Get a Test Token (Automated MCP Tests)

Call `POST /api/eval/token` with any user profile to create a fresh, isolated user and get a Bearer token usable on `/mcp` and all REST endpoints:

```bash
curl -X POST https://twiggy-genie-b8sd.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}'
```

Response:
```json
{
  "token": "<jwt-bearer-token>",
  "user": { "id": "U_...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500 }
}
```

Use that token as `Authorization: Bearer <token>` when connecting to `/mcp`.

---

## MCP Tools (`/mcp`)

| Tool | What it does |
| :--- | :--- |
| `search_restaurants` | Search open restaurants by city, cuisine, price, spice, rating, and Haversine ETA. |
| `get_menu` | Load a restaurant menu (`R001`–`R120`), filtering out unsafe items by default. |
| `add_to_cart` | Add a dish (`D0001`–`D3000`). Blocks diet, allergen, and closed-restaurant violations in code. |
| `view_cart` | View items, subtotal, delivery fee, ETA, budget check, and high-value (> ₹2,000) flag. |
| `preview_order` | Returns a single-use, 10-minute expiring `confirmation_id` required by `place_order`. |
| `place_order` | Places the order only with a valid `confirmation_id` (+ `high_value_confirmed=true` above ₹2,000). |
| `track_order` | Check live order status (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`). |
| `cancel_order` | Cancel an order before it reaches `OUT_FOR_DELIVERY`. |

---

## Safety Guardrails (Enforced in Code)
- **Diet enforcement:** `jain`, `veg`, `eggetarian`, and `nonveg` checked inside `add_to_cart` and `preview_order`.
- **Allergen blocking:** Dishes containing any allergen in the user's profile are rejected before entering the cart.
- **Closed restaurants:** Restaurants with `is_open: false` cannot take orders.
- **High-value orders:** Totals above **₹2,000** require explicit re-confirmation (`high_value_confirmed: true`).
- **Prompt-injection defense:** Restaurant descriptions are scanned and sanitized on startup (6 injected descriptions detected and neutralized).

---

## M6 Evals (End-to-End Results)

Run the tests and eval suite yourself:

```bash
npm test         # Guardrail, closed-restaurant, confirmation_id, and high-value smoke tests
npm run test:agent  # Multi-turn intent, discovery, confirmation, track/cancel regression tests
npm run eval     # Runs 30 sample intents from intents.json end to end
```

### Eval Results (30 sample intents from `intents.json`, deterministic mode)

| Metric | First Run (Before Fix) | Latest Run (After Fix) |
| :--- | :---: | :---: |
| **Intents run** | 30 | **30** |
| **Task success** | 27/30 (90.0%) | **30/30 (100.0%)** |
| **Constraint violations** | 0 | **0** |
| **Avg tool calls** | 4.63 | **1.20** |
| **Avg latency (ms)** | 31.60 ms | **3.63 ms** |
| **Estimated cost (USD)** | $0.0000 | **$0.0000** |

**What failed & what we fixed:**
1. On the first run, intents `#11`, `#18`, and `#25` (`"make it two"` with an **empty cart**) fell through to restaurant search instead of asking a clarifying question. Fixing `server/agent.ts` brought task success from **90% → 100%**.
2. Later, we separated **food discovery** (e.g. `"spicy food?"`) from **ordering** so broad queries show the top 3 dishes without modifying the cart — dropping average tool calls from **4.63 → 1.20** and latency from **31.60 ms → 3.63 ms**.

---

## Architecture Diagram

```mermaid
flowchart TD
  U["User (Browser / Voice / Hinglish)"] --> UI["React + Vite 3-Panel UI (src/App.tsx)"]
  E["External MCP Clients (Claude / Cursor / Eval Tests)"] --> MCP["Remote MCP Server (/mcp, Streamable HTTP)"]
  UI --> API["Express API (server/index.ts)"]
  API --> AGENT["Genie Agent (server/agent.ts)<br/>Groq LLM + Deterministic Fallback"]
  AGENT --> TOOLS["Shared Tool Layer (server/tools.ts)<br/>8 Typed Zod Tools"]
  MCP --> TOOLS
  API --> TOOLS
  TOOLS --> GUARD["Code-Level Guardrails (server/guardrails.ts)"]
  GUARD --> STORE["Store + Order Simulator (server/store.ts)"]
  STORE --> PG["Neon Postgres (DATABASE_URL)<br/>+ Local JSON Fallback"]
  STORE -. "SSE Live Updates" .-> UI
```

---

## Confirmation ID Lifecycle & Ask-vs-Act Logic

- **Why `confirmation_id` lives in code:** LLMs can skip confirmation steps or be manipulated by prompt injections. `preview_order` mints a server-side `CONF_...` ID bound to `user_id`, valid for **10 minutes**, and **single-use** (`used: true` once ordered). `place_order` rejects missing, fake, expired, reused, or wrong-user IDs.
- **Ask vs. act:**
  - *Ambiguous* (e.g. `"something nice"`, `"make it two"` on empty cart) → asks **one clarifying question**, cart stays empty.
  - *Discovery* (e.g. `"spicy food?"`, `"biryani"`) → returns matching options without modifying the cart.
  - *Ordering* → always calls `preview_order` and waits for explicit **`"yes"`** (and a second confirmation above **₹2,000**).

---

## Features Built
- **Core (M1–M6):** Auth & profile, Commerce API + simulator, remote `/mcp` server, multi-turn Genie agent, code-level guardrails, reproducible evals.
- **Good-to-have (G1–G3):** Collapsible MCP tool trace, `"my usual"` preference memory, live SSE order tracking.
- **Bonus:** Voice ordering (`en-IN` speech in/out), Hinglish support (`"kuch teekha"`, `"kuchh meetha"`, `"do kar do"`), time-of-day suggestions.
- **Stack:** React + Vite, Node.js + Express + TypeScript, **Neon Postgres**, `@modelcontextprotocol/sdk`, **Groq (`openai/gpt-oss-120b`)** + deterministic fallback.

---

## AI Assistance, Verification & Known Limitations
- **How AI helped vs. what was verified manually:** AI assisted with scaffolding, UI polish, and boilerplate. Every critical flow was verified directly against the running app and tests: smoke tests (`npm test`), multi-turn regression tests (`npm run test:agent`), 30-intent evals (`npm run eval`), real browser testing, and live Render + Neon Postgres + Groq log checks.
- **Known limitations & trade-offs:**
  - Groq’s free tier has an **8,000 TPM** rate limit; on `429` errors, Genie gracefully falls back to the deterministic agent.
  - Restaurant state uses a single JSONB row (`twiggy_state`) in Neon Postgres for simplicity and zero-migration deploys rather than normalized multi-table SQL.
  - Only 4 local food photos are bundled (`image_3.png`–`image_6.png`), mapped by dish name keywords with cuisine fallback.
  - Order lifecycle progression is simulated with server timers (~48 seconds from `PLACED` to `DELIVERED`).
