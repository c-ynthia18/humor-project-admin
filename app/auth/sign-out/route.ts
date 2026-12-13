import { NextRequest, NextResponse } from "next/server";
import { requestOrigin } from "@/lib/request-origin";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request)) {
    return new NextResponse("Forbidden", { status: 403 });
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "local" });
  const destination = error ? "/?error=Could+not+sign+out.+Try+again." : "/";
  return NextResponse.redirect(new URL(destination, requestOrigin(request)), 303);
}
