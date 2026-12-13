import { NextRequest, NextResponse } from "next/server";
import { requestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: new URL("/auth/callback", requestOrigin(request)).href,
      queryParams: { prompt: "select_account" },
    },
  });
  if (data.url && !error) return NextResponse.redirect(data.url);
  return NextResponse.redirect(new URL("/?error=Could+not+start+Google+sign-in.", requestOrigin(request)));
}
