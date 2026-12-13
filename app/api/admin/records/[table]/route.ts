import { requestOrigin } from "@/lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/require-admin";
import { adminClient } from "@/lib/supabase/admin";
import { resources, uuid, validateFields } from "@/lib/admin-records";
import { recordPeople, recordRelationships, type DisplayRecord } from "@/lib/admin-record-display";

type Context = { params: Promise<{ table: string }> };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const lookup = (table: string) => Object.hasOwn(resources, table) ? resources[table] : undefined;
const privateResponse = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: NextRequest, { params }: Context) {
  if (!await verifyAdmin()) return fail("Superadmin access required.", 403);
  const { table } = await params;
  const config = lookup(table);
  if (!config) return fail("Resource not found.", 404);
  const page = Number(request.nextUrl.searchParams.get("page") ?? 0);
  const chain = request.nextUrl.searchParams.get("chain");
  if (!Number.isSafeInteger(page) || page < 0 || page > 1000000 || (chain && (!uuid.test(chain) || table !== "prompt_chain_steps"))) return fail("Invalid page or chain.");
  const db = adminClient();
  if (table === "llm_models") {
    const { data, count, error } = await db.from("llm_models").select("*,llm_providers(name)", { count: "exact" })
      .order("created_at", { ascending: false }).order("id").range(page * 25, page * 25 + 24);
    if (error) return fail(error.message, 500);
    const [current, candidates] = await Promise.all([
      db.rpc("get_default_generation_model").maybeSingle(),
      data.length
        ? db.from("generation_default_candidates").select("id").in("id", data.map(row => row.id))
        : { data: [], error: null },
    ]);
    const configError = current.error ?? candidates.error;
    if (configError) return fail(configError.message, 500);
    const eligible = new Set(candidates.data?.map(row => row.id));
    return NextResponse.json({
      records: data.map(({ llm_providers: provider, ...row }) => ({
        ...row, provider_name: provider?.name ?? null, can_be_default: eligible.has(row.id),
      })),
      total: count,
      generationDefault: current.data,
    }, privateResponse);
  }
  const relationships = recordRelationships[table];
  let query = db.from(table).select(relationships ? "*," + relationships : "*", { count: "exact" });
  if (table === "prompt_chain_mix") query = query.eq("is_consumer_route", false);
  if (table === "prompt_chain_steps") query = chain ? query.eq("prompt_chain_id", chain) : query.order("prompt_chain_id");
  const { data, count, error } = await query.order(config.sort ?? "created_at", { ascending: table === "prompt_chain_steps" })
    .order("id").range(page * 25, page * 25 + 24).overrideTypes<DisplayRecord[], { merge: false }>();
  if (error) return fail(error.message, 500);
  try {
    const [{ field, people }, scores] = await Promise.all([
      recordPeople(db, table, data),
      table === "generations" ? Promise.all(data.map(({ id }) => db.rpc("get_generation_score", { target_generation: id }))) : [],
    ]);
    const failed = scores.find(score => score.error);
    if (failed?.error) return fail(failed.error.message, 500);
    const storage = db.storage.from("memes");
    const records = data.map(({ chain, model_details: model, provider, term, request_details: requestDetails, media, ...row }, index) => {
      const userId = field ? row[field] : null;
      const path = media?.image_path ?? row.image_path;
      return {
        ...row,
        person_name: userId ? people.get(userId) ?? userId : null,
        chain_name: chain?.name ?? null,
        model_label: row.model_name ?? model?.name ?? null,
        provider_name: provider?.name ?? null,
        term_key: term?.key ?? null,
        request_prompt: requestDetails?.prompt ?? null,
        media_caption: media?.caption ?? null,
        image_url: path ? storage.getPublicUrl(path).data.publicUrl : null,
        ...(scores[index] ? { score: scores[index].data } : {}),
      };
    });
    return NextResponse.json({ records, total: count }, privateResponse);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Could not load related records.", 500);
  }
}

async function write(request: NextRequest, { params }: Context, creating: boolean) {
  if (request.headers.get("origin") !== requestOrigin(request)) return fail("Request origin is invalid.", 403);
  const user = await verifyAdmin();
  if (!user) return fail("Superadmin access required.", 403);
  const { table } = await params;
  const config = lookup(table);
  if (!config?.fields || (creating ? config.mode !== "crud" : !config.mode)) return fail("Operation unavailable.", 405);
  const body = await request.json().catch(() => null);
  if (!creating && !uuid.test(body?.id ?? "")) return fail("Provide a valid record ID.");
  let values;
  try { values = validateFields(table, config.fields, creating ? body : body?.values, creating); }
  catch (error) { return fail(error instanceof Error ? error.message : "Invalid fields."); }

  const db = adminClient();
  if (table === "generations" && typeof values.image_path === "string") {
    const { error } = await db.storage.from("memes").info(values.image_path);
    if (error) return fail("Could not verify the image in storage: " + error.message);
  }
  if (!creating && ["terms", "prompt_chain_mix", "ai_generation_examples"].includes(table)) values.updated_at = new Date().toISOString();
  let query = creating
    ? db.from(table).insert(table === "generations" ? { ...values, creator_id: user.id, model: "admin-manual" } : values)
    : db.from(table).update(values).eq("id", body.id);
  if (table === "prompt_chain_mix") query = query.eq("is_consumer_route", false);
  const { data, error } = await query.select("*").maybeSingle();
  if (error) return fail(error.message);
  if (!data) return fail("Record not found.", 404);
  return NextResponse.json({ record: data }, { status: creating ? 201 : 200 });
}

export function POST(request: NextRequest, context: Context) { return write(request, context, true); }
export function PATCH(request: NextRequest, context: Context) { return write(request, context, false); }

export async function DELETE(request: NextRequest, { params }: Context) {
  if (request.headers.get("origin") !== requestOrigin(request)) return fail("Request origin is invalid.", 403);
  if (!await verifyAdmin()) return fail("Superadmin access required.", 403);
  const { table } = await params;
  if (lookup(table)?.mode !== "crud") return fail("Operation unavailable.", 405);
  const id = request.nextUrl.searchParams.get("id") ?? "";
  if (!uuid.test(id)) return fail("Provide a valid record ID.");
  const { data, error } = await adminClient().from(table).delete().eq("id", id).select("id").maybeSingle();
  if (error) return fail(error.message);
  if (!data) return fail("Record not found.", 404);
  return NextResponse.json({ id: data.id });
}
