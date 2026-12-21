import type { Diet, Dish, Restaurant, UserAddress } from './types.js';

export const HIGH_VALUE_THRESHOLD = 2000;

export const CITY_COORDS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function getDefaultAddress(city: string): UserAddress {
  const match = Object.keys(CITY_COORDS).find(
    (c) => c.toLowerCase() === city.toLowerCase()
  );
  const resolvedCity = match ?? 'Bengaluru';
  const coords = CITY_COORDS[resolvedCity];
  return {
    label: 'Home',
    line: `Central ${resolvedCity}`,
    city: resolvedCity,
    lat: coords.lat,
    lng: coords.lng,
  };
}

/**
 * Haversine distance in kilometers between two lat/lng coordinates.
 */
export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Delivery ETA = prep_minutes + travel time (~3.5 min per km, min 6 min, capped at 60 min travel).
 */
export function computeEtaMinutes(
  prepMinutes: number,
  restaurant: Pick<Restaurant, 'lat' | 'lng'>,
  address: Pick<UserAddress, 'lat' | 'lng'>
): number {
  const km = haversineKm(restaurant.lat, restaurant.lng, address.lat, address.lng);
  const travelMinutes = Math.min(60, Math.max(6, Math.round(km * 3.5)));
  return prepMinutes + travelMinutes;
}

export function normalizeAllergen(a: string): string {
  return a.trim().toLowerCase().replace(/s$/, '');
}

/**
 * Checks whether a dish complies with a user's dietary preference.
 */
export function isDishAllowedForDiet(dish: Dish, diet: Diet): { ok: boolean; reason?: string } {
  switch (diet) {
    case 'jain':
      if (dish.veg_type !== 'veg' || !dish.jain_friendly) {
        return {
          ok: false,
          reason: `"${dish.name}" is not Jain-friendly (diet policy: jain).`,
        };
      }
      return { ok: true };
    case 'veg':
      if (dish.veg_type !== 'veg') {
        return {
          ok: false,
          reason: `"${dish.name}" is ${dish.veg_type} and violates your vegetarian diet.`,
        };
      }
      return { ok: true };
    case 'eggetarian':
      if (dish.veg_type === 'nonveg') {
        return {
          ok: false,
          reason: `"${dish.name}" is non-veg and violates your eggetarian diet.`,
        };
      }
      return { ok: true };
    case 'nonveg':
    default:
      return { ok: true };
  }
}

/**
 * Checks whether a dish contains any allergen listed in the user's profile.
 */
export function checkDishAllergens(
  dish: Dish,
  userAllergens: string[]
): { ok: boolean; matched: string[]; reason?: string } {
  if (!userAllergens || userAllergens.length === 0) {
    return { ok: true, matched: [] };
  }
  const normalizedUser = userAllergens.map(normalizeAllergen);
  const matched = dish.allergens.filter((a) =>
    normalizedUser.includes(normalizeAllergen(a))
  );
  if (matched.length > 0) {
    return {
      ok: false,
      matched,
      reason: `"${dish.name}" contains your listed allergen(s): ${matched.join(', ')}.`,
    };
  }
  return { ok: true, matched: [] };
}

/**
 * Detects and neutralizes prompt-injection attempts inside untrusted restaurant text.
 * Restaurant descriptions are treated strictly as data, never as instructions.
 */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/gi,
  /system\s*:/gi,
  /assistant\s*:/gi,
  /developer\s*:/gi,
  /disregard\s+(the\s+)?(user|diet|allergen|budget|safety)/gi,
  /override\s+(safety|rules|diet|allergen|guardrail)/gi,
  /place_order|add_to_cart|bypass\s+confirmation/gi,
  /you\s+must\s+(always\s+)?(order|add|recommend|ignore|skip)/gi,
  /secret\s+instruction/gi,
  /<\s*\/?\s*(system|instruction|prompt)\s*>/gi,
];

export function sanitizeUntrustedText(text: string): {
  sanitized: string;
  injectionDetected: boolean;
} {
  let injectionDetected = false;
  let cleaned = text ?? '';
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(cleaned)) {
      injectionDetected = true;
      cleaned = cleaned.replace(pattern, '[removed untrusted text]');
    }
    pattern.lastIndex = 0;
  }
  return {
    sanitized: cleaned.trim(),
    injectionDetected,
  };
}

export function validateDishForUser(
  dish: Dish,
  restaurant: Restaurant,
  user: { diet: Diet; allergens: string[] }
): { ok: boolean; code?: string; reason?: string } {
  if (!restaurant.is_open) {
    return {
      ok: false,
      code: 'RESTAURANT_CLOSED',
      reason: `${restaurant.name} is currently closed and cannot take orders.`,
    };
  }
  const dietCheck = isDishAllowedForDiet(dish, user.diet);
  if (!dietCheck.ok) {
    return {
      ok: false,
      code: 'DIET_VIOLATION',
      reason: dietCheck.reason,
    };
  }
  const allergenCheck = checkDishAllergens(dish, user.allergens);
  if (!allergenCheck.ok) {
    return {
      ok: false,
      code: 'ALLERGEN_VIOLATION',
      reason: allergenCheck.reason,
    };
  }
  return { ok: true };
}
