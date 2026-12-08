import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
/** A browser-safe Supabase client configured with the publishable key or legacy anon fallback. */
export const supabase =
  url && key
    ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
    : null;
/** Returns the configured Supabase client or explains which environment values are missing. */
export function requireSupabase() {
  if (!supabase)
    throw new Error(
      'Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and a publishable or anon key.',
    );
  return supabase;
}
