import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';

let supabaseInstance: SupabaseClient | null = null;

function initSupabase(): SupabaseClient {
  if (supabaseInstance) return supabaseInstance;

  if (!supabaseUrl || !supabaseAnonKey) {
    supabaseInstance = createClient(
      'https://placeholder.supabase.co',
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder'
    );
    return supabaseInstance;
  }

  supabaseInstance = createClient(supabaseUrl, supabaseAnonKey);
  return supabaseInstance;
}

export const supabase = initSupabase();