/* Storage paths are dynamic and may refer to any configured Supabase project. */
/* eslint-disable @next/next/no-img-element */
"use client";
import { useEffect, useState } from "react";

type ImageItem = { path: string; url: string; updatedAt: string; linkedToMedia: boolean };
const accept = "image/jpeg,image/png,image/webp";
const endpoint = "/api/admin/images";
const listing = endpoint + "?includeUsage=true";
const pageSize = 12;
const lastPage = (count: number) => Math.max(0, Math.ceil(count / pageSize) - 1);

async function request(url: string, options?: RequestInit) {
  const response = await fetch(url, { cache: "no-store", ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error ?? `Image request failed (HTTP ${response.status}).`);
  return data;
}
export default function ImageManager() {
  const [images, setImages] = useState<ImageItem[]>([]);
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(0);
  useEffect(() => {
    let current = true;
    request(listing).then(data => { if (current) setImages(data.images); })
      .catch(error => { if (current) { setFailed(true); setMessage(error.message); } })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  async function change(method?: "POST" | "PATCH" | "DELETE", file?: File, path?: string) {
    setSaving(true);
    setFailed(false);
    setMessage("");
    try {
      if (method === "DELETE") {
        const data = await request(endpoint + "?path=" + encodeURIComponent(path ?? ""), { method });
        if (data.path !== path) throw new Error("The server did not confirm which image was deleted.");
        const remaining = images.filter(image => image.path !== path);
        setImages(remaining);
        setPage(current => Math.min(current, lastPage(remaining.length)));
        setMessage("Image deleted.");
        return;
      }
      if (file) {
        const form = new FormData();
        form.set("file", file);
        if (path) form.set("path", path);
        await request(endpoint, { method, body: form });
      }
      const data = await request(listing);
      setImages(data.images);
      setPage(current => !method || method === "POST" ? 0 : Math.min(current, lastPage(data.images.length)));
      setMessage(method === "PATCH" ? "Image replaced." : method === "POST" ? "Image uploaded." : "");
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : "Image operation failed.");
    } finally { setSaving(false); }
  }

  return <section className="mt-8 rounded-3xl border-2 border-[#d5c586] bg-[#fff8e8] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="display text-3xl font-black">Image library</h2>
      <button disabled={loading || saving} className="underline" onClick={() => void change()}>Refresh images</button>
    </div>
    <label className="mt-4 block text-sm font-bold">Upload image
      <input disabled={loading || saving} type="file" accept={accept} className="mt-2 block" onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void change("POST", file);
      }} />
    </label>
    {message && <p role={failed ? "alert" : "status"} className="mt-3 text-sm">{message}</p>}
    {loading ? <p className="mt-4">Loading images…</p> : !images.length && !failed ? <p className="mt-4">No images yet.</p> : null}
    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {images.slice(page * pageSize, (page + 1) * pageSize).map(image =>
        <article key={image.path} className="overflow-hidden rounded-xl border border-[#d5c586] bg-white">
          <img loading="lazy" src={image.url + "?v=" + encodeURIComponent(image.updatedAt ?? "")} alt={image.path} className="aspect-square w-full object-cover" />
          <div className="space-y-2 p-3 text-xs"><p className="break-all">{image.path}</p>
            <label className="block font-bold">Replace image
              <input disabled={saving} type="file" accept={accept} className="mt-1 block w-full" onChange={event => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void change("PATCH", file, image.path);
              }} />
            </label>
            {image.linkedToMedia
              ? <p className="text-red-900"><strong>Used by AI media.</strong> Clear or replace the Image field on each linked AI media record, then refresh images to enable deletion.</p>
              : <button disabled={saving} onClick={() => { if (confirm("Delete this image permanently?")) void change("DELETE", undefined, image.path); }}
                  className="font-bold text-red-900 underline">Delete image</button>}
          </div>
        </article>)}
    </div>
    {images.length > pageSize && <div className="mt-4 flex items-center gap-4 text-sm">
      <button disabled={!page || saving} className="underline disabled:opacity-50" onClick={() => setPage(page - 1)}>Previous</button>
      <span>{page * pageSize + 1}–{Math.min((page + 1) * pageSize, images.length)} of {images.length}</span>
      <button disabled={page === lastPage(images.length) || saving} className="underline disabled:opacity-50" onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>;
}
