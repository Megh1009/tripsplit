export type Role = 'admin' | 'member';
export type Currency = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED' | 'CAD' | 'AUD' | 'JPY';
export type Trip = {
  id: string;
  name: string;
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  base_currency: Currency;
  join_code: string;
  status: 'active' | 'closed' | 'cancelled';
  created_at: string;
  version: number;
};
export type Member = {
  id: string;
  trip_id: string;
  name: string;
  role: Role;
  joined_at: string;
  left_at: string | null;
  is_active: boolean;
  payment_qr_url?: string | null;
  upi_id?: string | null;
};
export type Stop = {
  id: string;
  trip_id: string;
  position: number;
  name: string;
  arrival_at: string | null;
  departure_at: string | null;
  stay_duration_hours: number | null;
  notes: string;
  lat?: number | null;
  lng?: number | null;
};
export type Leg = {
  id: string;
  trip_id: string;
  from_stop_id: string;
  to_stop_id: string;
  mode: 'car' | 'bus' | 'train' | 'flight' | 'bike' | 'walk';
  duration_text: string | null;
  notes: string;
};
export type Expense = {
  id: string;
  trip_id: string;
  title: string;
  amount_minor: number;
  category: 'stay' | 'food' | 'transport' | 'activities' | 'shopping' | 'other';
  expense_at: string;
  paid_by: string;
  split_type: 'equal' | 'exact' | 'percent' | 'shares';
  is_fixed_cost: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  version: number;
};
export type Share = {
  id: string;
  expense_id: string;
  member_id: string;
  share_minor: number;
  force_included?: boolean;
};
export type Settlement = {
  trip_id: string;
  from_member: string;
  to_member: string;
  amount_minor: number;
  is_paid: boolean;
};
