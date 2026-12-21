# Twiggy Genie — Order Food From Any AI Assistant Over MCP

Built for **India AI Open, Round 2 — AI Engineer (Build)**.

Twiggy Genie exposes a food-delivery commerce backend, a remote **Streamable HTTP MCP server at `/mcp`**, and a **React web agent** that uses the exact same tool layer with code-level safety guardrails.

## Quick Start

```bash
npm install
cp .env.example .env
npm run build
npm start
```

Open `http://localhost:3000`.

### Development Mode
```bash
npm run dev       # Express API + /mcp on http://localhost:3000
npm run dev:web   # Vite frontend on http://localhost:5173
```

## Automated Test Token Contract

Create a fresh isolated user and obtain a bearer token usable against `/mcp` and all REST endpoints:

```bash
curl -X POST http://localhost:3000/api/eval/token \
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

Use that token as `Authorization: Bearer <token>` on `/mcp` (Streamable HTTP).

## MCP Tools (`/mcp`)

| Tool | Purpose |
| :--- | :--- |
| `search_restaurants` | Search open restaurants with city, cuisine, price, spice, rating, and Haversine ETA filters. |
| `get_menu` | Fetch restaurant menu (`R001`–`R120`). Unsafe items (diet/allergen) are filtered out by default. |
| `add_to_cart` | Add dish (`D0001`–`D3000`). Enforces diet, allergen, and open-restaurant rules in code. |
| `view_cart` | View cart items, subtotal, delivery fee, ETA, and high-value (> ₹2,000) flags. |
| `preview_order` | Returns an unexpired, single-use `confirmation_id` required by `place_order`. |
| `place_order` | Places the order only with a valid `confirmation_id` (+ `high_value_confirmed=true` above ₹2,000). |
| `track_order` | Returns order status and timeline (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`). |
| `cancel_order` | Cancels an order before it reaches `OUT_FOR_DELIVERY`. |

## Guardrails (Enforced in Code)
- **Diet enforcement**: `jain`, `veg`, `eggetarian`, `nonveg` checked inside `add_to_cart` and `preview_order`.
- **Allergen blocking**: Any dish containing a user allergen is rejected before entering the cart.
- **Closed restaurants**: `is_open: false` restaurants cannot accept orders.
- **High-value orders**: Orders exceeding **₹2,000** require explicit `high_value_confirmed: true`.
- **Prompt injection sanitization**: Restaurant descriptions are scanned and sanitized at load time; restaurant text is treated strictly as untrusted data, never as instructions.

## Tests & Evals

```bash
npm test      # Smoke tests for guardrails, closed restaurants, confirmation_id, and high-value flow
npm run eval  # Runs 30 sample intents from intents.json end to end
```

> Run `npm test` and `npm run eval` after `npm install`.

### Eval Results (30 intents from `intents.json`)

| Metric | Before Fix | After Fix |
| :--- | :--- | :--- |
| Intents run | 30 | 30 |
| Task success | 27/30 (90.0%) | **30/30 (100.0%)** |
| Constraint violations | 0 | **0** |
| Avg tool calls | 4.63 | 3.97 |
| Avg latency (ms) | 31.60 | 20.47 |
| Estimated cost (USD) | $0.0000 | $0.0000 |

**Eval failure caught & fixed:** Intents `#11`, `#18`, and `#25` (`"make it two"`) arrived with an empty cart, and the agent originally fell through to restaurant search instead of asking a clarifying question. Updated `server/agent.ts` to ask `"Your cart is currently empty — which dish or restaurant would you like two of?"` with `askedClarifyingQuestion: true`.
