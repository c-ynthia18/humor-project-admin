import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function checkAdmin() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (!user) return { user: null, allowed: false, error: authError?.status && authError.status >= 500 ? "Authentication is temporarily unavailable." : null };
  const { data, error } = await supabase.from("profiles").select("is_superadmin").eq("id", user.id).maybeSingle();
  return { user, allowed: data?.is_superadmin === true, error: error ? "Could not verify administrative access. Check the shared profile migration and permissions." : null };
}

export async function requireAdmin() {
  const access = await checkAdmin();
  if (access.error) redirect("/?error=" + encodeURIComponent(access.error));
  if (!access.user) redirect("/");
  if (!access.allowed) redirect("/not-authorized");
  return access.user;
}

export async function verifyAdmin() {
  const access = await checkAdmin();
  return access.allowed ? access.user : null;
}
