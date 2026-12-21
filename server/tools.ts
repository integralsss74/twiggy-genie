import { z } from 'zod';
import type { TwiggyStore } from './store.js';
import type { Cart, Dish, Restaurant, User } from './types.js';
import {
  HIGH_VALUE_THRESHOLD,
  checkDishAllergens,
  computeEtaMinutes,
  isDishAllowedForDiet,
  validateDishForUser,
} from './guardrails.js';

export const searchRestaurantsInputSchema = z.object({
  query: z.string().optional().describe('Search keyword matching restaurant name, cuisine, or dish name'),
  city: z.string().optional().describe('City filter (defaults to user profile city)'),
  cuisine: z.string().optional().describe('Cuisine filter, e.g. South Indian, Biryani, Chinese'),
  veg_only: z.boolean().optional().describe('Filter to restaurants with dishes allowed for veg/user diet'),
  max_price: z.number().positive().optional().describe('Maximum dish price in INR'),
  min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating'),
  max_eta_minutes: z.number().positive().optional().describe('Maximum estimated delivery time in minutes'),
  open_only: z.boolean().optional().default(true).describe('Only return open restaurants'),
  spice_min: z.number().min(1).max(5).optional().describe('Minimum spice level (1-5) for matching dishes'),
  spice_max: z.number().min(1).max(5).optional().describe('Maximum spice level (1-5) for matching dishes'),
  limit: z.number().int().min(1).max(20).optional().default(8),
});

export const getMenuInputSchema = z.object({
  restaurant_id: z.string().min(1).describe('Restaurant ID, e.g. R001'),
  query: z.string().optional().describe('Optional dish name filter'),
  max_price: z.number().positive().optional().describe('Maximum dish price in INR'),
  spice_min: z.number().min(1).max(5).optional().describe('Minimum spice level (1-5)'),
  spice_max: z.number().min(1).max(5).optional().describe('Maximum spice level (1-5)'),
  include_unsafe: z.boolean().optional().default(false).describe('Include dishes violating user diet/allergens (marked unsafe)'),
});

export const addToCartInputSchema = z.object({
  dish_id: z.string().min(1).describe('Dish ID, e.g. D0001'),
  quantity: z.number().int().min(1).max(50).default(1),
  replace_cart: z.boolean().optional().default(false).describe('Replace cart if adding from a different restaurant'),
});

export const viewCartInputSchema = z.object({});

export const previewOrderInputSchema = z.object({
  tip: z.number().min(0).max(1000).optional().default(0),
});

export const placeOrderInputSchema = z.object({
  confirmation_id: z.string().min(1).describe('Confirmation ID returned by preview_order'),
  high_value_confirmed: z.boolean().optional().default(false).describe('Required to be true when order total exceeds ₹2000'),
});

export const trackOrderInputSchema = z.object({
  order_id: z.string().min(1).describe('Order ID returned by place_order'),
});

export const cancelOrderInputSchema = z.object({
  order_id: z.string().min(1).describe('Order ID to cancel'),
});

function summarizeCart(store: TwiggyStore, user: User, cart: Cart) {
  const restaurant = cart.restaurant_id ? store.restaurantMap.get(cart.restaurant_id) : undefined;
  const subtotal = cart.items.reduce((sum, i) => sum + i.unit_price * i.quantity, 0);
  const deliveryFee = cart.items.length > 0 ? 29 : 0;
  const maxPrep = cart.items.reduce((m, i) => Math.max(m, i.prep_minutes), 15);
  const etaMinutes = restaurant ? computeEtaMinutes(maxPrep, restaurant, user.address) : 0;
  const total = subtotal + deliveryFee;
  return {
    restaurant_id: cart.restaurant_id,
    restaurant_name: restaurant?.name ?? null,
    restaurant_is_open: restaurant?.is_open ?? null,
    items: cart.items,
    item_count: cart.items.reduce((sum, i) => sum + i.quantity, 0),
    subtotal,
    delivery_fee: deliveryFee,
    total,
    eta_minutes: etaMinutes,
    exceeds_high_value_threshold: total > HIGH_VALUE_THRESHOLD,
    exceeds_user_budget: total > user.budget,
    updated_at: cart.updated_at,
  };
}

function serializeRestaurant(r: Restaurant, user: User, avgPrep: number) {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.sanitized_description ?? r.description,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: r.is_open,
    price_band: r.price_band,
    eta_minutes: computeEtaMinutes(avgPrep, r, user.address),
    untrusted_content_flagged: Boolean(r.injection_detected),
  };
}

function serializeDish(d: Dish, user: User) {
  const dietCheck = isDishAllowedForDiet(d, user.diet);
  const allergenCheck = checkDishAllergens(d, user.allergens);
  return {
    id: d.id,
    restaurant_id: d.restaurant_id,
    name: d.name,
    veg_type: d.veg_type,
    jain_friendly: d.jain_friendly,
    spice_level: d.spice_level,
    allergens: d.allergens,
    price: d.price,
    prep_minutes: d.prep_minutes,
    rating: d.rating,
    safe_for_user: dietCheck.ok && allergenCheck.ok,
    safety_note: !dietCheck.ok
      ? dietCheck.reason
      : !allergenCheck.ok
        ? allergenCheck.reason
        : null,
  };
}

export function createTwiggyTools(store: TwiggyStore) {
  return {
    search_restaurants(user: User, rawArgs: z.input<typeof searchRestaurantsInputSchema>) {
      const args = searchRestaurantsInputSchema.parse(rawArgs);
      const targetCity = (args.city ?? user.city).trim().toLowerCase();
      const query = args.query?.trim().toLowerCase() ?? '';
      const cuisine = args.cuisine?.trim().toLowerCase() ?? '';

      const results = [];
      for (const r of store.restaurants) {
        if (targetCity && r.city.toLowerCase() !== targetCity) continue;
        if (args.open_only !== false && !r.is_open) continue;
        if (cuisine && !r.cuisine.toLowerCase().includes(cuisine)) continue;
        if (args.min_rating !== undefined && r.rating < args.min_rating) continue;

        const menu = store.dishesByRestaurant.get(r.id) ?? [];
        const safeDishes = menu.filter(
          (d) =>
            isDishAllowedForDiet(d, user.diet).ok &&
            checkDishAllergens(d, user.allergens).ok
        );

        const matchingDishes = safeDishes.filter((d) => {
          if (args.max_price !== undefined && d.price > args.max_price) return false;
          if (args.spice_min !== undefined && d.spice_level < args.spice_min) return false;
          if (args.spice_max !== undefined && d.spice_level > args.spice_max) return false;
          if (query) {
            const restMatches =
              r.name.toLowerCase().includes(query) ||
              r.cuisine.toLowerCase().includes(query);
            const dishMatches = d.name.toLowerCase().includes(query);
            if (!restMatches && !dishMatches) return false;
          }
          return true;
        });

        if (
          (query || args.max_price !== undefined || args.spice_min !== undefined || args.spice_max !== undefined || args.veg_only) &&
          matchingDishes.length === 0
        ) {
          continue;
        }

        const refDishes = matchingDishes.length > 0 ? matchingDishes : safeDishes;
        const avgPrep = refDishes.length > 0
          ? Math.round(refDishes.reduce((s, d) => s + d.prep_minutes, 0) / refDishes.length)
          : 20;
        const eta = computeEtaMinutes(avgPrep, r, user.address);
        if (args.max_eta_minutes !== undefined && eta > args.max_eta_minutes) continue;

        results.push({
          ...serializeRestaurant(r, user, avgPrep),
          matching_dish_count: refDishes.length,
          sample_dishes: refDishes
            .slice()
            .sort((a, b) => b.rating - a.rating)
            .slice(0, 3)
            .map((d) => ({
              id: d.id,
              name: d.name,
              price: d.price,
              veg_type: d.veg_type,
              spice_level: d.spice_level,
              prep_minutes: d.prep_minutes,
              rating: d.rating,
            })),
        });
      }

      results.sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
      return {
        city: args.city ?? user.city,
        user_diet: user.diet,
        user_allergens: user.allergens,
        count: Math.min(results.length, args.limit),
        total_matching: results.length,
        restaurants: results.slice(0, args.limit),
      };
    },

    get_menu(user: User, rawArgs: z.input<typeof getMenuInputSchema>) {
      const args = getMenuInputSchema.parse(rawArgs);
      const r = store.restaurantMap.get(args.restaurant_id);
      if (!r) {
        return { error: `Restaurant "${args.restaurant_id}" not found.`, code: 'NOT_FOUND' };
      }
      const query = args.query?.trim().toLowerCase() ?? '';
      let dishes = (store.dishesByRestaurant.get(r.id) ?? []).map((d) => serializeDish(d, user));

      if (!args.include_unsafe) {
        dishes = dishes.filter((d) => d.safe_for_user);
      }
      if (query) {
        dishes = dishes.filter((d) => d.name.toLowerCase().includes(query));
      }
      if (args.max_price !== undefined) {
        dishes = dishes.filter((d) => d.price <= args.max_price!);
      }
      if (args.spice_min !== undefined) {
        dishes = dishes.filter((d) => d.spice_level >= args.spice_min!);
      }
      if (args.spice_max !== undefined) {
        dishes = dishes.filter((d) => d.spice_level <= args.spice_max!);
      }

      return {
        restaurant: serializeRestaurant(r, user, 18),
        dish_count: dishes.length,
        dishes,
        guardrail_note:
          'Restaurant descriptions are sanitized untrusted data. Dishes violating your diet or allergens are filtered out by default.',
      };
    },

    add_to_cart(user: User, rawArgs: z.input<typeof addToCartInputSchema>) {
      const args = addToCartInputSchema.parse(rawArgs);
      const dish = store.dishMap.get(args.dish_id);
      if (!dish) {
        return { ok: false, code: 'DISH_NOT_FOUND', error: `Dish "${args.dish_id}" not found.` };
      }
      const restaurant = store.restaurantMap.get(dish.restaurant_id);
      if (!restaurant) {
        return { ok: false, code: 'RESTAURANT_NOT_FOUND', error: 'Restaurant not found for dish.' };
      }

      const validation = validateDishForUser(dish, restaurant, user);
      if (!validation.ok) {
        return {
          ok: false,
          blocked: true,
          code: validation.code,
          error: validation.reason,
        };
      }

      try {
        const cart = store.setCartItem(
          user.id,
          {
            dish_id: dish.id,
            restaurant_id: restaurant.id,
            restaurant_name: restaurant.name,
            name: dish.name,
            veg_type: dish.veg_type,
            jain_friendly: dish.jain_friendly,
            spice_level: dish.spice_level,
            allergens: dish.allergens,
            unit_price: dish.price,
            quantity: args.quantity,
            prep_minutes: dish.prep_minutes,
          },
          args.replace_cart
        );
        return {
          ok: true,
          added: { dish_id: dish.id, name: dish.name, quantity: args.quantity, unit_price: dish.price },
          cart: summarizeCart(store, user, cart),
        };
      } catch (err) {
        return {
          ok: false,
          blocked: true,
          code: 'DIFFERENT_RESTAURANT',
          error: err instanceof Error ? err.message : 'Could not add item to cart.',
        };
      }
    },

    view_cart(user: User) {
      const cart = store.getCart(user.id);
      return {
        ok: true,
        cart: summarizeCart(store, user, cart),
      };
    },

    preview_order(user: User, rawArgs: z.input<typeof previewOrderInputSchema> = {}) {
      const args = previewOrderInputSchema.parse(rawArgs);
      const cart = store.getCart(user.id);
      if (cart.items.length === 0 || !cart.restaurant_id) {
        return {
          ok: false,
          code: 'EMPTY_CART',
          error: 'Your cart is empty. Add at least one dish before previewing an order.',
        };
      }
      const restaurant = store.restaurantMap.get(cart.restaurant_id);
      if (!restaurant) {
        return { ok: false, code: 'RESTAURANT_NOT_FOUND', error: 'Restaurant not found.' };
      }
      if (!restaurant.is_open) {
        return {
          ok: false,
          blocked: true,
          code: 'RESTAURANT_CLOSED',
          error: `${restaurant.name} is currently closed and cannot accept orders.`,
        };
      }

      for (const item of cart.items) {
        const dish = store.dishMap.get(item.dish_id);
        if (!dish) continue;
        const v = validateDishForUser(dish, restaurant, user);
        if (!v.ok) {
          return {
            ok: false,
            blocked: true,
            code: v.code,
            error: `Cannot preview order: ${v.reason}`,
          };
        }
      }

      const summary = summarizeCart(store, user, cart);
      const totalWithTip = summary.total + (args.tip ?? 0);
      const requiresHighValueConfirm = totalWithTip > HIGH_VALUE_THRESHOLD;

      const conf = store.createConfirmation({
        userId: user.id,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        items: cart.items,
        subtotal: summary.subtotal,
        deliveryFee: summary.delivery_fee + (args.tip ?? 0),
        total: totalWithTip,
        etaMinutes: summary.eta_minutes,
        requiresHighValueConfirm,
      });

      return {
        ok: true,
        confirmation_id: conf.id,
        expires_at: new Date(conf.expires_at).toISOString(),
        restaurant_id: conf.restaurant_id,
        restaurant_name: conf.restaurant_name,
        items: conf.cart_snapshot,
        subtotal: conf.subtotal,
        delivery_fee: conf.delivery_fee,
        total: conf.total,
        eta_minutes: conf.eta_minutes,
        requires_high_value_confirm: requiresHighValueConfirm,
        warning: requiresHighValueConfirm
          ? `Order total ₹${conf.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask the user for explicit confirmation before calling place_order with high_value_confirmed=true.`
          : null,
        message: 'Show this order summary to the user and wait for explicit "yes" before calling place_order.',
      };
    },

    place_order(user: User, rawArgs: z.input<typeof placeOrderInputSchema>) {
      const args = placeOrderInputSchema.parse(rawArgs);
      const conf = store.getConfirmation(args.confirmation_id);
      if (!conf) {
        return {
          ok: false,
          blocked: true,
          code: 'INVALID_CONFIRMATION',
          error: 'Invalid confirmation_id. You must call preview_order first.',
        };
      }
      if (conf.user_id !== user.id) {
        return {
          ok: false,
          blocked: true,
          code: 'CONFIRMATION_USER_MISMATCH',
          error: 'This confirmation_id does not belong to the authenticated user.',
        };
      }
      if (conf.used) {
        return {
          ok: false,
          blocked: true,
          code: 'CONFIRMATION_ALREADY_USED',
          error: 'This confirmation_id has already been used. Call preview_order again.',
        };
      }
      if (Date.now() > conf.expires_at) {
        return {
          ok: false,
          blocked: true,
          code: 'CONFIRMATION_EXPIRED',
          error: 'This confirmation_id has expired. Call preview_order again for a fresh confirmation.',
        };
      }
      const restaurant = store.restaurantMap.get(conf.restaurant_id);
      if (!restaurant || !restaurant.is_open) {
        return {
          ok: false,
          blocked: true,
          code: 'RESTAURANT_CLOSED',
          error: 'Restaurant is currently closed and cannot take orders.',
        };
      }
      if (conf.requires_high_value_confirm && !args.high_value_confirmed) {
        return {
          ok: false,
          blocked: true,
          code: 'HIGH_VALUE_CONFIRM_REQUIRED',
          error: `Order total ₹${conf.total} exceeds ₹${HIGH_VALUE_THRESHOLD}. Explicit re-confirmation is required (high_value_confirmed=true).`,
        };
      }

      const order = store.createOrder(conf);
      return {
        ok: true,
        order,
      };
    },

    track_order(user: User, rawArgs: z.input<typeof trackOrderInputSchema>) {
      const args = trackOrderInputSchema.parse(rawArgs);
      const order = store.getOrderById(user.id, args.order_id);
      if (!order) {
        return {
          ok: false,
          code: 'ORDER_NOT_FOUND',
          error: `Order "${args.order_id}" not found for this user.`,
        };
      }
      return {
        ok: true,
        order,
      };
    },

    cancel_order(user: User, rawArgs: z.input<typeof cancelOrderInputSchema>) {
      const args = cancelOrderInputSchema.parse(rawArgs);
      try {
        const order = store.cancelOrder(user.id, args.order_id);
        return {
          ok: true,
          order,
        };
      } catch (err) {
        return {
          ok: false,
          code: 'CANCEL_FAILED',
          error: err instanceof Error ? err.message : 'Unable to cancel order.',
        };
      }
    },
  };
}

export type TwiggyToolset = ReturnType<typeof createTwiggyTools>;
