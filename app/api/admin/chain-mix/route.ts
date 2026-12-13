import { NextRequest, NextResponse } from "next/server";
import { uuid } from "@/lib/admin-records";
import { requestOrigin } from "@/lib/request-origin";
import { verifyAdmin } from "@/lib/require-admin";
import { adminClient } from "@/lib/supabase/admin";

function fail(error: string, status = 400) {
  return NextResponse.json({ error }, { status });
}

export async function GET() {
  if (!await verifyAdmin()) return fail("Superadmin access required.", 403);
  const db = adminClient();
  const chains = [];
  for (let offset = 0; ; offset += 200) {
    const { data, error } = await db.rpc("get_consumer_chain_mix").range(offset, offset + 199);
    if (error) return fail(error.message, 500);
    chains.push(...data);
    if (data.length < 200) break;
  }
  return NextResponse.json({ chains }, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function PATCH(request: NextRequest) {
  if (request.headers.get("origin") !== requestOrigin(request) || !await verifyAdmin()) {
    return fail("Superadmin access required.", 403);
  }
  const { weights } = await request.json().catch(() => ({})) ?? {};
  if (!Array.isArray(weights) || !weights.length || weights.some(row =>
    typeof row?.id !== "string" || !uuid.test(row.id) || !Number.isInteger(row.weight) || row.weight < 0 || row.weight > 100
  ) || new Set(weights.map(row => row.id)).size !== weights.length) {
    return fail("Enter one whole-number weight from 0 to 100 per chain.");
  }
  const { error } = await adminClient().rpc("save_consumer_chain_mix", {
    weights: weights.map(({ id, weight }) => ({ id, weight })),
  });
  return error ? fail(error.message) : NextResponse.json({ saved: true });
}
