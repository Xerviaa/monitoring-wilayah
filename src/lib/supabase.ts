import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export interface BaliRegencyRow {
  id: string;
  regency_name: string;
  vessel_count: number;
  location_label: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  notes: string | null;
  updated_at: string;
}