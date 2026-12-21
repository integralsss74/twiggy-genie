# Architecture — Twiggy Genie

## Overview

Single-origin TypeScript monorepo serving:
1. **Twiggy Commerce API** (`server/index.ts`, `server/store.ts`) — seeded directly from the v1 dataset (`R001`–`R120`, `D0001`–`D3000`), with JSON file persistence (`data/db.json`), strict per-user isolation, Haversine ETA, and a timer-driven order status simulator.
2. **Remote MCP Server** (`server/mcp.ts`) — Streamable HTTP at `/mcp` using `@modelcontextprotocol/sdk`, authenticated per user with JWT Bearer tokens.
3. **Shared Tool Layer** (`server/tools.ts`) — Single source of truth for all 8 tools, Zod schemas, and code-level guardrails (`server/guardrails.ts`).
4. **Genie Web Agent** (`server/agent.ts`) — Calls the exact same tool handlers as `/mcp`. Handles ambiguous queries, multi-turn edits, preview/confirm, and high-value double confirmation.
5. **React Web App** (`src/App.tsx`) — Auth/profile setup, chat with expandable tool-call trace cards, live cart panel, and SSE live order tracking.

## Key Walkthrough Design Decisions

### 1. Why `confirmation_id` lives in code
An LLM can hallucinate, skip confirmation steps, or be manipulated by prompt injections. Therefore, `preview_order` mints a server-side `confirmation_id` (`CONF_...`) bound to `user_id`, expiring in 10 minutes, and single-use (`used: true` after ordering). `place_order` rejects any request missing a valid, unexpired, unused `confirmation_id` belonging to the authenticated user.

### 2. How the agent decides to ask vs act
- **Ambiguous requests** (e.g., `"something nice"`, `"surprise me"`) trigger **one** clarifying question (cuisine/budget) before searching.
- **Clear requests** execute `search_restaurants → get_menu → add_to_cart → preview_order`.
- **Before placing an order**, the agent always stops at `preview_order` and waits for explicit user confirmation (`"yes"`). Orders above **₹2,000** require a second explicit confirmation (`high_value_confirmed: true`).

### 3. Prompt injection defense
Restaurant `description` fields are treated strictly as untrusted data. `sanitizeUntrustedText()` in `server/guardrails.ts` detects and neutralizes embedded instructions (e.g. `ignore previous instructions`, `system:`, `place_order`) when loading the dataset, and flags `untrusted_content_flagged: true`.

### 4. Per-user isolation
Every cart, confirmation ID, and order stores `user_id` derived from the verified JWT bearer token. Automated test runs call `POST /api/eval/token` to spin up a fresh isolated user per test profile.
