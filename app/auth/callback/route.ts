import { NextRequest, NextResponse } from "next/server";
import { requestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const failure = new URL("/", requestOrigin(request));
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/admin", requestOrigin(request)));
    failure.searchParams.set("error", error.message);
  } else {
    failure.searchParams.set("error", request.nextUrl.searchParams.get("error_description")?.slice(0, 300) ?? "Google sign-in was canceled or could not be completed.");
  }
  return NextResponse.redirect(failure);
}
