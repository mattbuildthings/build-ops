import { createClient } from '@supabase/supabase-js';

// Both fall back to INERT placeholders, never to a real project.
//
// The URL used to default to the live Siteop project. That meant a deploy with
// VITE_SUPABASE_URL unset -- a fresh preview, a misconfigured environment --
// silently read and wrote production instead of failing. Pointing at nothing
// is the safer wrong answer: isSupabaseConfigured() reports it and the UI can
// say so, rather than the app quietly working against the wrong database.
//
// The key placeholder is a structurally valid but meaningless JWT (note the
// ref does not match any real project and the signature is the literal string
// "placeholder"). It exists only so createClient() does not throw at boot;
// nothing authenticates with it.
const PLACEHOLDER_URL = 'https://placeholder.supabase.co';
const PLACEHOLDER_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InBsYWNlaG9sZGVyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MjAyMDAwMDAwMH0.placeholder';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || PLACEHOLDER_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || PLACEHOLDER_ANON_KEY;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true
  }
});

/** True only when BOTH a real URL and a real anon key were supplied. */
export const isSupabaseConfigured = (): boolean => {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  return Boolean(
    url && url !== PLACEHOLDER_URL && key && key !== PLACEHOLDER_ANON_KEY
  );
};
