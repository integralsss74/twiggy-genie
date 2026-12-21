import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { authenticateRequest } from './auth.js';
import type { TwiggyStore } from './store.js';
import {
  addToCartInputSchema,
  cancelOrderInputSchema,
  createTwiggyTools,
  getMenuInputSchema,
  placeOrderInputSchema,
  previewOrderInputSchema,
  searchRestaurantsInputSchema,
  trackOrderInputSchema,
  viewCartInputSchema,
} from './tools.js';
import type { User } from './types.js';

function createUserMcpServer(store: TwiggyStore, user: User): McpServer {
  const tools = createTwiggyTools(store);
  const server = new McpServer({
    name: 'twiggy-genie-mcp',
    version: '1.0.0',
  });

  server.tool(
    'search_restaurants',
    'Search open restaurants in a city with cuisine, price, spice, rating, and ETA filters. Respects user diet and allergens automatically.',
    searchRestaurantsInputSchema.shape,
    async (args) => {
      const result = tools.search_restaurants(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    }
  );

  server.tool(
    'get_menu',
    'Get a restaurant menu by restaurant_id (e.g. R001). Unsafe dishes (diet/allergen violations) are filtered out by default.',
    getMenuInputSchema.shape,
    async (args) => {
      const result = tools.get_menu(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: 'error' in result,
      };
    }
  );

  server.tool(
    'add_to_cart',
    'Add a dish to the authenticated user cart. Enforces diet, allergen, and open-restaurant guardrails in code.',
    addToCartInputSchema.shape,
    async (args) => {
      const result = tools.add_to_cart(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !result.ok,
      };
    }
  );

  server.tool(
    'view_cart',
    'View the authenticated user cart with subtotal, delivery fee, ETA, and guardrail flags.',
    viewCartInputSchema.shape,
    async () => {
      const result = tools.view_cart(user);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    }
  );

  server.tool(
    'preview_order',
    'Preview the current cart order and generate an unexpired confirmation_id required by place_order.',
    previewOrderInputSchema.shape,
    async (args) => {
      const result = tools.preview_order(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !result.ok,
      };
    }
  );

  server.tool(
    'place_order',
    'Place an order using a valid confirmation_id from preview_order. Orders above ₹2000 require high_value_confirmed=true.',
    placeOrderInputSchema.shape,
    async (args) => {
      const result = tools.place_order(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !result.ok,
      };
    }
  );

  server.tool(
    'track_order',
    'Track an order status and timeline for the authenticated user.',
    trackOrderInputSchema.shape,
    async (args) => {
      const result = tools.track_order(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !result.ok,
      };
    }
  );

  server.tool(
    'cancel_order',
    'Cancel an active order that has not yet gone out for delivery.',
    cancelOrderInputSchema.shape,
    async (args) => {
      const result = tools.cancel_order(user, args);
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
        isError: !result.ok,
      };
    }
  );

  return server;
}

export function handleMcpRequest(store: TwiggyStore) {
  return async (req: Request, res: Response) => {
    const user = authenticateRequest(req, store);
    if (!user) {
      res.status(401).json({
        jsonrpc: '2.0',
        error: { code: -32001, message: 'Unauthorized: Bearer token required for /mcp.' },
        id: null,
      });
      return;
    }

    const server = createUserMcpServer(store, user);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal MCP error',
          },
          id: null,
        });
      }
    }
  };
}
