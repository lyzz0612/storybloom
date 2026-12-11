import "server-only";

import { createClient } from "@supabase/supabase-js";

// Database types are generated after the first linked Supabase deployment.
// Keep this server-only client schema-agnostic so fresh environments can run migrations first.
let client: ReturnType<typeof createClient<any>> | undefined;

function requireEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function getSupabaseAdminConfig() {
  return {
    url: requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    serviceRoleKey: requireEnv("SUPABASE_SERVICE_ROLE_KEY"),
  };
}

export function getSupabaseAdmin() {
  if (!client) {
    const { url, serviceRoleKey } = getSupabaseAdminConfig();
    client = createClient<any>(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}