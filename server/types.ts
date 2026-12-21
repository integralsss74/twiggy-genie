export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';

export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface Restaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  sanitized_description?: string;
  injection_detected?: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface UserAddress {
  label: string;
  line: string;
  city: string;
  lat: number;
  lng: number;
}

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address: UserAddress;
  createdAt: string;
  isEvalUser?: boolean;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address: UserAddress;
  createdAt: string;
}

export interface CartItem {
  dish_id: string;
  restaurant_id: string;
  restaurant_name: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price: number;
  quantity: number;
  prep_minutes: number;
}

export interface Cart {
  user_id: string;
  restaurant_id: string | null;
  items: CartItem[];
  updated_at: string;
}

export interface OrderConfirmation {
  id: string;
  user_id: string;
  cart_snapshot: CartItem[];
  restaurant_id: string;
  restaurant_name: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  requires_high_value_confirm: boolean;
  high_value_confirmed: boolean;
  created_at: number;
  expires_at: number;
  used: boolean;
}

export interface OrderStatusEvent {
  status: OrderStatus;
  at: string;
  note: string;
}

export interface Order {
  id: string;
  user_id: string;
  confirmation_id: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  eta_minutes: number;
  status: OrderStatus;
  timeline: OrderStatusEvent[];
  created_at: string;
  updated_at: string;
}

export interface ToolTrace {
  tool: string;
  args: Record<string, unknown>;
  result: unknown;
  duration_ms: number;
  blocked?: boolean;
}
