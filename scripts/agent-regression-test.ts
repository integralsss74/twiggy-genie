import assert from 'node:assert/strict';
import path from 'node:path';
import { TwiggyStore } from '../server/store.js';
import { runGenieAgent, type AgentSessionState } from '../server/agent.js';
import { isDishAllowedForDiet, checkDishAllergens } from '../server/guardrails.js';

const DATASET_DIR = path.resolve(
  process.cwd(),
  './1797832421911-twiggy_genie_v1/twiggy_genie_v1'
);

async function main() {
  const store = new TwiggyStore(DATASET_DIR, path.resolve(process.cwd(), './data/regression-db.json'));

  const user = store.createUser({
    email: `reg-${Date.now()}@twiggy.test`,
    password: 'password123',
    name: 'Regression User',
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Mumbai',
    budget: 400,
  });

  let state: AgentSessionState = {};

  // 1. Ambiguous request: must ask ONE clarifying question and NOT modify cart
  const ambig = await runGenieAgent({ store, user, message: 'something nice', history: [], state });
  assert.equal(ambig.intent, 'ambiguous');
  assert.equal(ambig.askedClarifyingQuestion, true);
  assert.equal(store.getCart(user.id).items.length, 0, 'Ambiguous query must not modify cart');
  state = ambig.state;
  console.log('PASS 1: Ambiguous query asks clarifying question and leaves cart empty.');

  // 2. Cart modify with empty cart: must ask clarifying question, NOT add random dish
  const emptyMod = await runGenieAgent({ store, user, message: 'make it two', history: [], state });
  assert.equal(emptyMod.intent, 'cart_modify');
  assert.equal(emptyMod.askedClarifyingQuestion, true);
  assert.equal(store.getCart(user.id).items.length, 0, 'make it two with empty cart must not add dish');
  state = emptyMod.state;
  console.log('PASS 2: "make it two" on empty cart asks clarifying question.');

  // 3. Discovery query "spicy food?": must NOT add to cart, must return top 3 dishes across restaurants
  const disc = await runGenieAgent({ store, user, message: 'spicy food?', history: [], state });
  assert.equal(disc.intent, 'discovery');
  assert.equal(store.getCart(user.id).items.length, 0, 'Discovery query must NEVER modify cart');
  assert.ok(disc.recommendations && disc.recommendations.length === 3, 'Must return top 3 recommendations');
  assert.equal(disc.traces.some((t) => t.tool === 'add_to_cart'), false, 'Discovery must not call add_to_cart');
  for (const r of disc.recommendations) {
    const dish = store.dishMap.get(r.dish_id)!;
    assert.ok(isDishAllowedForDiet(dish, user.diet).ok, `Recommended dish ${r.dish_name} must be veg`);
    assert.ok(checkDishAllergens(dish, user.allergens).ok, `Recommended dish ${r.dish_name} must be peanut-free`);
    assert.ok(dish.spice_level >= 3, `Recommended dish ${r.dish_name} must be spicy (>=3)`);
  }
  const uniqueRestaurants = new Set(disc.recommendations.map((r) => r.restaurant_id));
  assert.ok(uniqueRestaurants.size >= 2, 'Recommendations should rank across multiple restaurants');
  state = disc.state;
  console.log(`PASS 3: "spicy food?" returned top 3 safe spicy dishes across ${uniqueRestaurants.size} restaurants without modifying cart.`);

  // 4. Multi-turn follow-up: "order option 2" must add exact option #2 and preview (NOT place order)
  const expectedDish = disc.recommendations[1];
  const pick = await runGenieAgent({ store, user, message: 'order option 2', history: [], state });
  assert.equal(pick.intent, 'order');
  assert.equal(pick.needsConfirmation, true);
  assert.equal(pick.traces.some((t) => t.tool === 'place_order'), false, 'Must not place order before yes');
  const cartAfterPick = store.getCart(user.id);
  assert.equal(cartAfterPick.items.length, 1);
  assert.equal(cartAfterPick.items[0].dish_id, expectedDish.dish_id, 'Must add exact option #2 from context');
  assert.ok(pick.state.pendingConfirmationId, 'Must generate confirmation_id');
  state = pick.state;
  console.log(`PASS 4: "order option 2" added ${expectedDish.dish_name} (${expectedDish.dish_id}) and returned preview confirmation_id.`);

  // 5. Cart modify: "make it two" updates quantity and generates fresh preview
  const mod = await runGenieAgent({ store, user, message: 'make it two', history: [], state });
  assert.equal(mod.intent, 'cart_modify');
  assert.equal(mod.needsConfirmation, true);
  assert.equal(store.getCart(user.id).items[0].quantity, 2, 'Quantity must be updated to 2');
  state = mod.state;
  console.log('PASS 5: "make it two" updated cart quantity to 2 and refreshed preview.');

  // 6. Explicit confirm: "yes" places the order and clears cart
  const conf = await runGenieAgent({ store, user, message: 'yes', history: [], state });
  assert.equal(conf.intent, 'confirm');
  assert.equal(conf.traces.some((t) => t.tool === 'place_order'), true, 'Must call place_order on yes');
  assert.equal(store.getCart(user.id).items.length, 0, 'Cart must be cleared after placing order');
  const orders = store.listOrdersForUser(user.id);
  assert.equal(orders.length, 1);
  state = conf.state;
  console.log(`PASS 6: "yes" placed order ${orders[0].id} and cleared cart.`);

  // 7. Track and cancel order
  const track = await runGenieAgent({ store, user, message: `track order ${orders[0].id}`, history: [], state });
  assert.equal(track.intent, 'track');
  assert.equal(track.traces.some((t) => t.tool === 'track_order'), true);

  const cancel = await runGenieAgent({ store, user, message: `cancel order ${orders[0].id}`, history: [], state });
  assert.equal(cancel.intent, 'cancel');
  assert.equal(cancel.traces.some((t) => t.tool === 'cancel_order'), true);
  assert.equal(store.getOrderById(user.id, orders[0].id)?.status, 'CANCELLED');
  console.log('PASS 7: Track and cancel order intents verified.');

  console.log('\nALL AGENT REGRESSION TESTS PASSED.');
}

main().catch((err) => {
  console.error('AGENT REGRESSION TEST FAILED:', err);
  process.exit(1);
});
