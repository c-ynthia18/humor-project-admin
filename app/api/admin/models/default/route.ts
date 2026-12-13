import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/require-admin";
import { adminClient } from "@/lib/supabase/admin";
import { requestOrigin } from "@/lib/request-origin";
import { uuid } from "@/lib/admin-records";

export async function PATCH(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request) || !await verifyAdmin()) {
    return NextResponse.json({ error: "Superadmin access required." }, { status: 403 });
  }
  const { id } = (await request.json().catch(() => null)) ?? {};
  if (typeof id !== "string" || !uuid.test(id)) {
    return NextResponse.json({ error: "Choose a valid model." }, { status: 400 });
  }
  const { error } = await adminClient().rpc("set_default_generation_model", { model_id: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ id });
}
