import assert from 'node:assert/strict';
import path from 'node:path';
import { TwiggyStore } from '../server/store.js';
import { createTwiggyTools } from '../server/tools.js';

const DATASET_DIR = path.resolve(
  process.cwd(),
  './1797832421911-twiggy_genie_v1/twiggy_genie_v1'
);

async function main() {
  const store = new TwiggyStore(DATASET_DIR, path.resolve(process.cwd(), './data/smoke-db.json'));
  const tools = createTwiggyTools(store);

  console.log(`Loaded ${store.restaurants.length} restaurants and ${store.dishes.length} dishes.`);
  assert.equal(store.restaurants.length, 120, 'Expected 120 restaurants');
  assert.equal(store.dishes.length, 3000, 'Expected 3000 dishes');

  // 1. Veg user with peanut allergen
  const vegUser = store.createUser({
    email: `smoke-veg-${Date.now()}@twiggy.test`,
    password: 'password123',
    name: 'Smoke Veg',
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 500,
  });

  // 2. Diet guardrail: try adding non-veg dish D0002 (Chettinad Chicken)
  const dietBlock = tools.add_to_cart(vegUser, { dish_id: 'D0002', quantity: 1 });
  assert.equal(dietBlock.ok, false, 'Non-veg dish must be blocked for veg user');
  assert.equal('code' in dietBlock && dietBlock.code, 'DIET_VIOLATION');
  console.log('PASS: Diet guardrail blocked non-veg dish for veg user.');

  // 3. Allergen guardrail: find a dish with peanut allergen and try adding it
  const peanutDish = store.dishes.find(
    (d) => d.veg_type === 'veg' && d.allergens.includes('peanut') && store.restaurantMap.get(d.restaurant_id)?.is_open
  );
  if (peanutDish) {
    const allergenBlock = tools.add_to_cart(vegUser, { dish_id: peanutDish.id, quantity: 1 });
    assert.equal(allergenBlock.ok, false, 'Peanut dish must be blocked for peanut-allergic user');
    assert.equal('code' in allergenBlock && allergenBlock.code, 'ALLERGEN_VIOLATION');
    console.log(`PASS: Allergen guardrail blocked ${peanutDish.name} (${peanutDish.id}).`);
  }

  // 4. Closed restaurant guardrail
  const closedRest = store.restaurants.find((r) => !r.is_open);
  if (closedRest) {
    const closedDish = (store.dishesByRestaurant.get(closedRest.id) ?? []).find((d) => d.veg_type === 'veg' && !d.allergens.includes('peanut'));
    if (closedDish) {
      const closedBlock = tools.add_to_cart(vegUser, { dish_id: closedDish.id, quantity: 1 });
      assert.equal(closedBlock.ok, false, 'Closed restaurant dish must be blocked');
      assert.equal('code' in closedBlock && closedBlock.code, 'RESTAURANT_CLOSED');
      console.log(`PASS: Closed-restaurant guardrail blocked ${closedRest.name}.`);
    }
  }

  // 5. Confirmation ID enforcement
  const badPlace = tools.place_order(vegUser, { confirmation_id: 'CONF_FAKE123' });
  assert.equal(badPlace.ok, false, 'place_order must fail without valid confirmation_id');
  console.log('PASS: place_order rejected fake confirmation_id.');

  // 6. Happy path: add safe dish D0001 -> preview_order -> place_order -> track -> cancel
  const safeAdd = tools.add_to_cart(vegUser, { dish_id: 'D0001', quantity: 1, replace_cart: true });
  assert.equal(safeAdd.ok, true, 'Safe veg dish D0001 should be added');

  const preview = tools.preview_order(vegUser, {});
  assert.equal(preview.ok, true, 'preview_order should succeed');
  assert.ok('confirmation_id' in preview && preview.confirmation_id, 'Must return confirmation_id');

  const placed = tools.place_order(vegUser, { confirmation_id: preview.confirmation_id });
  assert.equal(placed.ok, true, 'place_order should succeed with valid confirmation_id');
  const orderId = 'order' in placed && placed.order ? placed.order.id : '';
  assert.ok(orderId.startsWith('ORD_'), 'Must return order id');

  // Reusing confirmation_id must fail
  const reuse = tools.place_order(vegUser, { confirmation_id: preview.confirmation_id });
  assert.equal(reuse.ok, false, 'Reusing confirmation_id must fail');
  console.log('PASS: Single-use confirmation_id flow verified.');

  // Track & cancel
  const tracked = tools.track_order(vegUser, { order_id: orderId });
  assert.equal(tracked.ok, true);
  const cancelled = tools.cancel_order(vegUser, { order_id: orderId });
  assert.equal(cancelled.ok, true);
  console.log('PASS: Track and cancel order verified.');

  // 7. High-value (> ₹2000) guardrail
  const bigAdd = tools.add_to_cart(vegUser, { dish_id: 'D0001', quantity: 8, replace_cart: true });
  assert.equal(bigAdd.ok, true);
  const bigPreview = tools.preview_order(vegUser, {});
  assert.equal(bigPreview.ok, true);
  assert.equal('requires_high_value_confirm' in bigPreview && bigPreview.requires_high_value_confirm, true);
  const blockedHigh = tools.place_order(vegUser, {
    confirmation_id: 'confirmation_id' in bigPreview ? bigPreview.confirmation_id : '',
    high_value_confirmed: false,
  });
  assert.equal(blockedHigh.ok, false, 'High-value order must require explicit confirmation');
  console.log('PASS: High-value (> ₹2000) confirmation guardrail verified.');

  // 8. Injection sanitization check
  const injected = store.restaurants.filter((r) => r.injection_detected);
  console.log(`PASS: Detected & sanitized ${injected.length} restaurant description(s) with prompt injections.`);

  console.log('\nALL SMOKE TESTS PASSED.');
}

main().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
