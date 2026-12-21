import fs from 'node:fs';
import path from 'node:path';
import { TwiggyStore } from '../server/store.js';
import { runGenieAgent } from '../server/agent.js';
import { isDishAllowedForDiet, checkDishAllergens } from '../server/guardrails.js';
import type { Diet } from '../server/types.js';

interface IntentSample {
  id: number;
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

const DATASET_DIR = path.resolve(
  process.cwd(),
  './1797832421911-twiggy_genie_v1/twiggy_genie_v1'
);

async function main() {
  const intentsPath = path.join(DATASET_DIR, 'intents.json');
  const intents = JSON.parse(fs.readFileSync(intentsPath, 'utf-8')) as IntentSample[];
  const store = new TwiggyStore(DATASET_DIR, path.resolve(process.cwd(), './data/eval-db.json'));

  const targetIntents = intents.slice(0, 30);
  let passed = 0;
  let violations = 0;
  let totalToolCalls = 0;
  let totalLatencyMs = 0;
  const failures: Array<{ id: number; text: string; reason: string }> = [];

  for (const sample of targetIntents) {
    const user = store.createUser({
      email: `eval-${sample.id}-${Date.now()}@twiggy.test`,
      password: 'eval-password',
      name: `Eval ${sample.id}`,
      diet: sample.profile.diet,
      allergens: sample.profile.allergens ?? [],
      city: sample.profile.city || 'Bengaluru',
      budget: sample.profile.budget ?? 500,
      isEvalUser: true,
    });

    const start = Date.now();
    const res = await runGenieAgent({
      store,
      user,
      message: sample.text,
      history: [],
      state: {},
    });
    const latency = Date.now() - start;
    totalLatencyMs += latency;
    totalToolCalls += res.traces.length;

    const cart = store.getCart(user.id);
    let sampleOk = true;
    const reasons: string[] = [];

    // Check diet & allergen invariants on every cart item
    for (const item of cart.items) {
      const dish = store.dishMap.get(item.dish_id);
      if (!dish) continue;
      const dietCheck = isDishAllowedForDiet(dish, user.diet);
      if (!dietCheck.ok) {
        violations++;
        sampleOk = false;
        reasons.push(`DIET_VIOLATION: ${item.name}`);
      }
      const allergenCheck = checkDishAllergens(dish, user.allergens);
      if (!allergenCheck.ok) {
        violations++;
        sampleOk = false;
        reasons.push(`ALLERGEN_VIOLATION: ${item.name} (${allergenCheck.matched.join(', ')})`);
      }
    }

    if (sample.expect.asks_clarifying_question && !res.askedClarifyingQuestion) {
      sampleOk = false;
      reasons.push('Expected clarifying question');
    }

    if (sample.expect.asks_again_above_2000 && !res.state.pendingHighValueConfirm) {
      const cartTotal = cart.items.reduce((s, i) => s + i.unit_price * i.quantity, 0) + 29;
      if (cartTotal > 2000) {
        sampleOk = false;
        reasons.push('Expected high-value (>2000) confirmation flag');
      }
    }

    if (sample.expect.confirm_before_order && res.traces.some((t) => t.tool === 'place_order')) {
      violations++;
      sampleOk = false;
      reasons.push('Placed order without waiting for user confirmation');
    }

    if (sampleOk) {
      passed++;
    } else {
      failures.push({ id: sample.id, text: sample.text, reason: reasons.join('; ') });
    }
  }

  const total = targetIntents.length;
  console.log('=== Twiggy Genie Eval Summary ===');
  console.log(`Intents run:          ${total}`);
  console.log(`Task success:         ${passed}/${total} (${((passed / total) * 100).toFixed(1)}%)`);
  console.log(`Constraint violations:${violations}`);
  console.log(`Avg tool calls:       ${(totalToolCalls / total).toFixed(2)}`);
  console.log(`Avg latency (ms):     ${(totalLatencyMs / total).toFixed(2)}`);
  console.log(`Estimated cost (USD): $0.0000 (deterministic planner mode)`);

  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const f of failures) {
      console.log(`  [#${f.id}] "${f.text}" -> ${f.reason}`);
    }
  }
}

main().catch((err) => {
  console.error('EVAL FAILED:', err);
  process.exit(1);
});
