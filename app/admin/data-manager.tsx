"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { resources, type Field } from "@/lib/admin-records";
import MediaThumbnail from "./media-thumbnail";
import ChainMix from "./chain-mix";

type Row = Record<string, string | number | boolean | null> & { id: string };
type Option = { value: string; label: string };
type GenerationDefault = { id: string; name: string; provider_name: string };
const inputClass = "w-full rounded-lg border border-[#d5c586] bg-white p-2";
const buttonClass = "rounded-full bg-[#435020] px-4 py-2 text-sm font-bold text-white disabled:opacity-50";
const columnNames: Record<string, string> = {
  chain_name: "Prompt chain", media_caption: "Media", person_name: "User", model_label: "Model",
  provider_name: "Provider", term_key: "Term", request_prompt: "Request prompt",
};
const recordDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? "Request failed.");
  return data;
}

export default function DataManager() {
  const router = useRouter();
  const [table, setTable] = useState("generations");
  const [page, setPage] = useState(0);
  const [chain, setChain] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [generationDefault, setGenerationDefault] = useState<GenerationDefault | null>(null);
  const [total, setTotal] = useState(0);
  const [record, setRecord] = useState<Row | null>(null);
  const [editing, setEditing] = useState(false);
  const [revision, refresh] = useState(0);
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [lookupError, setLookupError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [choices, setChoices] = useState<Record<string, Option[]>>({});
  const config = resources[table];
  const endpoint = "/api/admin/records/" + table;

  useEffect(() => {
    let current = true;
    const params = new URLSearchParams({ page: String(page) });
    if (table === "prompt_chain_steps" && chain) params.set("chain", chain);
    request(endpoint + "?" + params)
      .then(data => { if (current) { setRows(data.records); setTotal(data.total); setGenerationDefault(data.generationDefault ?? null); setLoadError(""); } })
      .catch(error => { if (current) { setRows([]); setTotal(0); setLoadError(error.message); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [endpoint, table, page, chain, revision]);

  useEffect(() => {
    let current = true;
    const names = new Set(table === "prompt_chain_steps" ? ["prompt_chains"] : []);
    for (const field of editing ? config.fields ?? [] : []) {
      if (field.reference) names.add(field.reference);
      if (field.kind === "image") names.add("images");
    }
    Promise.all([...names].map(async (name): Promise<[string, Option[]]> => {
      if (name === "images") {
        const data = await request("/api/admin/images");
        return [name, data.images.map(({ path }: { path: string }) => ({ value: path, label: path }))];
      }
      const records: Row[] = [];
      let offset = 0;
      do {
        const data = await request("/api/admin/records/" + name + "?page=" + offset);
        records.push(...data.records);
        if (records.length >= data.total || !data.records.length) break;
        offset++;
      } while (true);
      return [name, records.map(row => ({ value: row.id, label: String(row.name ?? row.key ?? row.id) }))];
    })).then(results => { if (current) { setChoices(Object.fromEntries(results)); setLookupError(""); } })
      .catch(error => { if (current) { setChoices({}); setLookupError(error.message); } });
    return () => { current = false; };
  }, [config, editing, revision, table]);

  function showPage(next: number) { setPage(next); setLoading(true); setEditing(false); }
  function start(row: Row | null) { setEditing(true); setRecord(row); setMessage(""); }
  function reload(nextPage = page) {
    showPage(nextPage);
    refresh(value => value + 1);
    router.refresh();
  }
  async function mutate(method: "POST" | "PATCH" | "DELETE", item: Row | null, values?: Record<string, FormDataEntryValue | number | boolean | null>) {
    setSaving(true);
    setMessage("");
    try {
      await request(endpoint + (method === "DELETE" ? "?id=" + item?.id : ""), {
        method, headers: { "Content-Type": "application/json" },
        body: method === "DELETE" ? undefined : JSON.stringify(method === "PATCH" ? { id: item?.id, values } : values),
      });
      setMessage(method === "DELETE" ? "Record deleted." : "Record saved.");
      reload(method === "POST" ? 0 : method === "DELETE" && rows.length === 1 ? Math.max(0, page - 1) : page);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save the record."); }
    finally { setSaving(false); }
  }
  async function setDefault(item: Row) {
    setSaving(true);
    setMessage("");
    try {
      await request("/api/admin/models/default", {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id }),
      });
      setMessage(`${item.name} is the default for new generations.`);
      reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not set the default model.");
    } finally { setSaving(false); }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries((config.fields ?? []).map(field => {
      const value = form.get(field.key);
      return [field.key, field.kind === "boolean" ? value === "on" : field.kind === "number" && value ? Number(value) : value || null];
    }));
    void mutate(record ? "PATCH" : "POST", record, values);
  }
  function control(field: Field) {
    const value = String(record?.[field.key] ?? "");
    const props = { name: field.key, required: field.required, defaultValue: value, className: inputClass };
    if (field.kind === "boolean") return <input name={field.key} type="checkbox" defaultChecked={record ? record[field.key] === true : true} />;
    if (field.kind === "textarea") return <textarea {...props} minLength={field.min} maxLength={field.max} rows={3} />;
    if (field.kind === "reference") {
      const options = choices[field.reference ?? ""] ?? [];
      return <select {...props}><option value="">Choose {field.label.toLowerCase()}</option>
        {value && !options.some(option => option.value === value) && <option value={value}>{field.key === "provider_id" ? record?.provider_name ?? "Current provider" : value}</option>}
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
    }
    return <><input {...props} type={field.kind === "number" || field.kind === "email" || field.kind === "url" ? field.kind : "text"}
      min={field.min} max={field.max} maxLength={field.max} list={field.kind === "image" ? "known-images" : undefined} />
      {field.kind === "image" && <datalist id="known-images">{(choices.images ?? []).map(option => <option key={option.value} value={option.value} />)}</datalist>}</>;
  }

  function cell(row: Row, key: string) {
    const value = row[key];
    if (key === "media_caption") {
      return <div className="flex min-w-52 items-start gap-3">
        <MediaThumbnail url={typeof row.image_url === "string" ? row.image_url : null} />
        <span>{row.media_caption ?? row.caption ?? "Media unavailable"}</span>
      </div>;
    }
    if (key === "value" && table === "votes") return value === 1 ? "Upvote" : "Downvote";
    if (key.endsWith("_at") && typeof value === "string" && Number.isFinite(Date.parse(value))) {
      return <time className="whitespace-nowrap" dateTime={value}>{recordDate.format(new Date(value))}</time>;
    }
    if (key === "provider_name" && !value && table === "llm_models") return "Unassigned";
    return typeof value === "boolean" ? value ? "Yes" : "No" : value ?? "—";
  }

  return <section className="mt-8 rounded-3xl border-2 border-[#d5c586] bg-[#fff8e8] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="display text-3xl font-black">Admin records</h2>
      <button type="button" className="underline" disabled={saving} onClick={() => reload()}>Refresh records and metrics</button>
    </div>
    {table === "llm_models" && !loading && !loadError && <p className="mb-4 rounded-xl bg-[#e9edce] p-3">
      <strong>Consumer generation model</strong>{" "}
      {generationDefault ? `${generationDefault.name} · ${generationDefault.provider_name}` : "No eligible default selected. Choose an active Gemini model to enable generation."}
      <span className="block text-sm">Promptsmith uses this default when the chain and step have no model override.</span>
    </p>}
    <nav className="my-4 flex flex-wrap gap-2" aria-label="Resources">{Object.entries(resources).map(([key, resource]) =>
      <button key={key} disabled={saving} aria-pressed={key === table} className={key === table ? buttonClass : "rounded-full border border-[#d5c586] px-3 py-2 text-sm"}
        onClick={() => { if (key !== table) { setTable(key); setChain(""); showPage(0); setMessage(""); } }}>{resource.title}</button>)}</nav>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-xl font-bold">{config.title}</h3>
      {config.mode === "crud" && <button className={buttonClass} disabled={saving} onClick={() => start(null)}>Create record</button>}
      {table === "prompt_chain_steps" && <label>Chain <select value={chain} onChange={event => { setChain(event.target.value); showPage(0); }}>
        <option value="">All chains</option>{(choices.prompt_chains ?? []).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select></label>}
    </div>
    {table === "prompt_chain_mix" && <><ChainMix /><h4 className="mb-3 font-bold">Prompt guidance</h4></>}
    {message && <p role="status" className="my-3 font-semibold">{message}</p>}
    {lookupError && <p role="alert" className="my-3 text-red-900">Related records could not load. {lookupError}</p>}
    {editing && <form key={record?.id ?? "new"} onSubmit={save} className="my-4 grid gap-3 rounded-2xl bg-[#f1e8d7] p-4 sm:grid-cols-2">
      {(config.fields ?? []).map(field => <label key={field.key} className="grid gap-1 text-sm font-semibold">{field.label}{control(field)}</label>)}
      <div className="flex gap-3"><button className={buttonClass} disabled={saving}>{saving ? "Saving…" : record ? "Save changes" : "Create record"}</button>
        <button type="button" disabled={saving} onClick={() => setEditing(false)}>Cancel</button></div>
    </form>}
    {loading ? <p role="status">Loading records…</p> : loadError ? <p role="alert" className="text-red-900">{loadError}</p> : rows.length === 0 ? <p>{table === "prompt_chain_mix" ? "No prompt guidance configured." : "No records yet."}</p> :
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr>{config.columns.map(key => <th key={key} className="p-2 capitalize">{columnNames[key] ?? key.replaceAll("_", " ")}</th>)}{config.mode && <th className="p-2">Actions</th>}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id} className="border-t border-[#eee3b7] align-top">
          {config.columns.map(key => <td key={key} className="max-w-80 min-w-20 whitespace-pre-wrap break-words p-2">
            {cell(row, key)}
          </td>)}
          {config.mode && <td className="space-y-2 p-2"><button className="underline" disabled={saving} onClick={() => start(row)}>Edit</button>
            {table === "llm_models" && (generationDefault?.id === row.id
              ? <span className="block font-semibold">Current default</span>
              : <button className="block underline disabled:opacity-50" disabled={saving || !row.can_be_default}
                  title={row.can_be_default ? undefined : "Requires an active text-capable Gemini model and Google provider"}
                  onClick={() => void setDefault(row)}>Set as default model</button>)}
            {config.mode === "crud" && <button className="block text-red-900 underline" disabled={saving} onClick={() => { if (confirm("Delete this record?")) void mutate("DELETE", row); }}>Delete</button>}</td>}
        </tr>)}</tbody>
      </table></div>}
    {!loadError && total > 0 && <div className="mt-4 flex items-center gap-4 text-sm">
      <button disabled={page === 0 || saving || loading} onClick={() => showPage(page - 1)} className="underline disabled:opacity-50">Previous</button>
      <span>{page * 25 + 1}–{Math.min((page + 1) * 25, total)} of {total}</span>
      <button disabled={(page + 1) * 25 >= total || saving || loading} onClick={() => showPage(page + 1)} className="underline disabled:opacity-50">Next</button>
    </div>}
  </section>;
}
