import type { adminClient } from "@/lib/supabase/admin";

type Database = ReturnType<typeof adminClient>;
type DisplayField = { name?: string; key?: string; prompt?: string; caption?: string; image_path?: string | null };
export type DisplayRecord = {
  id: string;
  creator_id?: string;
  user_id?: string;
  requester_id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  model_name?: string | null;
  image_path?: string | null;
  chain?: DisplayField | null;
  model_details?: DisplayField | null;
  provider?: DisplayField | null;
  term?: DisplayField | null;
  request_details?: DisplayField | null;
  media?: DisplayField | null;
};

export const recordRelationships: Partial<Record<string, string>> = {
  generations: "chain:prompt_chains(name)",
  votes: "media:generations(caption,image_path)",
  prompt_chains: "model_details:llm_models(name)",
  prompt_chain_steps: "chain:prompt_chains(name),model_details:llm_models(name)",
  prompt_chain_mix: "chain:prompt_chains(name),term:terms(key)",
  generation_requests: "chain:prompt_chains(name),model_details:llm_models(name)",
  llm_responses: "request_details:generation_requests(prompt),model_details:llm_models(name),provider:llm_providers(name)",
  ai_generation_examples: "chain:prompt_chains(name)",
};

type ProfileName = { id: string; first_name?: string | null; last_name?: string | null };
function fullName(profile: ProfileName) {
  return [profile.first_name?.trim(), profile.last_name?.trim()].filter(Boolean).join(" ");
}

export async function recordPeople(db: Database, table: string, records: DisplayRecord[]) {
  const field: "id" | "creator_id" | "user_id" | "requester_id" | null =
    table === "profiles" ? "id" : table === "generations" ? "creator_id" : table === "votes" ? "user_id" : table === "generation_requests" ? "requester_id" : null;
  const people = new Map<string, string>();
  if (!field) return { field, people };
  const ids = [...new Set(records.map(row => row[field]).filter((id): id is string => Boolean(id)))];
  if (!ids.length) return { field, people };

  const profiles = table === "profiles"
    ? records
    : await db.from("profiles").select("id,first_name,last_name").in("id", ids).then(({ data, error }) => {
      if (error) throw new Error(error.message);
      return data;
    });

  for (const profile of profiles) {
    const name = fullName(profile);
    if (name) people.set(profile.id, name);
  }

  await Promise.all(ids.filter(id => !people.has(id)).map(async id => {
    const { data, error } = await db.auth.admin.getUserById(id);
    if (error && error.status !== 404) throw new Error(error.message);
    people.set(id, data?.user?.email?.trim() || id);
  }));
  return { field, people };
}
