export type Field = {
  key: string; label: string;
  kind?: "textarea" | "number" | "boolean" | "email" | "url" | "reference" | "image";
  required?: boolean; reference?: string; min?: number; max?: number;
};
const field = (key: string, label: string, options: Omit<Field, "key" | "label"> = {}): Field => ({ key, label, ...options });
const active = field("is_active", "Active", { kind: "boolean" });
const name = field("name", "Name", { required: true, max: 120 });
const chain = field("prompt_chain_id", "Prompt chain", { kind: "reference", reference: "prompt_chains" });
const provider = field("provider_id", "Provider", { kind: "reference", reference: "llm_providers", required: true });
const description = field("description", "Description", { kind: "textarea", max: 2000 });
const text = (key: string, label: string, max = 10000) => field(key, label, { kind: "textarea", required: true, max });
type Resource = { title: string; columns: string[]; sort?: string; mode?: "crud" | "update"; fields?: Field[] };
export const resources: Record<string, Resource> = {
  generations: { title: "AI media", columns: ["media_caption", "prompt", "model", "chain_name", "person_name", "score", "created_at"], mode: "crud", fields: [
    text("caption", "Caption", 500), { ...text("prompt", "Prompt", 280), min: 8 }, field("image_path", "Image", { kind: "image" }),
  ] },
  profiles: { title: "Profiles", columns: ["person_name", "is_superadmin", "created_at"] },
  votes: { title: "Ratings", columns: ["value", "media_caption", "person_name", "created_at"] },
  prompt_chains: { title: "Prompt chains", columns: ["name", "description", "model_label", "is_active", "updated_at"] },
  prompt_chain_steps: { title: "Chain steps", columns: ["chain_name", "step_order", "title", "role", "template", "input_type", "output_type", "model_label"], sort: "step_order" },
  prompt_chain_mix: { title: "Chain mix", columns: ["chain_name", "label", "term_key", "weight", "updated_at"], sort: "updated_at", mode: "update", fields: [
    field("label", "Label", { required: true, max: 120 }), field("term_id", "Term", { kind: "reference", reference: "terms" }),
    field("weight", "Weight", { kind: "number", required: true, min: 0, max: 100 }),
  ] },
  terms: { title: "Terms", columns: ["key", "value", "description"], mode: "crud", fields: [
    field("key", "Key", { required: true, max: 120 }), text("value", "Value", 2000), description,
  ] },
  generation_requests: { title: "Generation requests", columns: ["status", "source", "prompt", "person_name", "chain_name", "model_label", "error_message", "created_at", "finished_at"] },
  llm_responses: { title: "LLM responses", columns: ["request_prompt", "step_order", "step_title", "model_label", "provider_name", "response_text", "latency_ms", "created_at"] },
  ai_generation_examples: { title: "AI examples", columns: ["title", "input_prompt", "expected_output", "chain_name", "is_active"], mode: "crud", fields: [
    field("title", "Title", { required: true, max: 120 }), text("input_prompt", "Input prompt"), text("expected_output", "Expected output"), chain, active,
  ] },
  llm_models: { title: "LLM models", columns: ["name", "provider_name", "context_window", "is_active"], mode: "crud", fields: [
    name, provider, field("context_window", "Context window", { kind: "number", min: 1, max: 2147483647 }), active,
  ] },
  llm_providers: { title: "LLM providers", columns: ["name", "api_base_url", "is_active"], mode: "crud", fields: [
    name, field("api_base_url", "API base URL", { kind: "url" }), active,
  ] },
  allowed_signup_domains: { title: "Signup domains", columns: ["domain", "is_active"], mode: "crud", fields: [
    field("domain", "Domain", { required: true, max: 253 }), active,
  ] },
  whitelisted_email_addresses: { title: "Email exceptions", columns: ["email", "note"], mode: "crud", fields: [
    field("email", "Email", { kind: "email", required: true, max: 254 }), field("note", "Note", { max: 1000 }),
  ] },
};
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const imagePath = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[^/\\\u0000-\u001f]+(?:\/[^/\\\u0000-\u001f]+)*$/;

export function validateFields(table: string, fields: Field[], raw: unknown, creating: boolean) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Provide record fields.");
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some((key) => !fields.some((field) => field.key === key))) throw new Error("Unknown record field.");
  const result: Record<string, string | number | boolean | null> = {};
  for (const field of fields) {
    const value = body[field.key];
    if (value === undefined && !creating) continue;
    if (value === undefined && field.kind === "boolean") continue;
    if (value == null || value === "") {
      if (field.required) throw new Error(field.label + " is required.");
      result[field.key] = null;
    } else if (field.kind === "boolean") {
      if (typeof value !== "boolean") throw new Error(field.label + " must be true or false.");
      result[field.key] = value;
    } else if (field.kind === "number") {
      if (typeof value !== "number" || !Number.isInteger(value) || value < (field.min ?? 0) || value > (field.max ?? 2147483647)) {
        throw new Error(`${field.label} must be a whole number from ${field.min ?? 0} to ${field.max ?? 2147483647}.`);
      }
      result[field.key] = value;
    } else {
      if (typeof value !== "string") throw new Error(field.label + " must be text.");
      const trimmed = value.trim();
      if (trimmed.length < (field.min ?? (field.required ? 1 : 0)) || trimmed.length > (field.max ?? 2048)) throw new Error(field.label + " has an invalid length.");
      if (field.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) throw new Error("Enter a valid email.");
      if (field.key === "domain" && !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(trimmed)) throw new Error("Enter a domain such as example.com.");
      if (field.kind === "reference" && !uuid.test(trimmed)) throw new Error("Choose a valid " + field.label.toLowerCase() + ".");
      if (field.kind === "image" && !imagePath.test(trimmed)) throw new Error("Enter a valid image path.");
      if (field.kind === "url") {
        const url = URL.parse(trimmed);
        if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error("Enter a valid HTTPS API base URL.");
      }
      result[field.key] = !trimmed ? null : field.kind === "email" || table === "allowed_signup_domains" && field.key === "domain" ? trimmed.toLowerCase() : trimmed;
    }
  }
  if (!Object.keys(result).length) throw new Error("Provide at least one field.");
  return result;
}
