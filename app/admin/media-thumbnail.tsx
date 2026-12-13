"use client";

import { useState } from "react";

export default function MediaThumbnail({ url }: { url?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const frame = "flex h-16 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#d5c586] bg-[#f1e8d7]";
  if (!url || failedUrl === url) {
    return <span className={frame + " px-1 text-center text-xs text-[#68764d]"}>{url ? "Image unavailable" : "No image"}</span>;
  }
  return <a className={frame} href={url} target="_blank" rel="noreferrer" aria-label="View full meme image">
    {/* The image URL comes from the configured Supabase project. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img className="h-full w-full object-contain" src={url} alt="" width={80} height={64}
      loading="lazy" onError={() => setFailedUrl(url)} />
  </a>;
}
