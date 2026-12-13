import { requireAdmin } from "@/lib/require-admin";
import { adminClient } from "@/lib/supabase/admin";
import AuthButton from "@/components/auth-button";
import DataManager from "./data-manager";
import ImageManager from "./image-manager";
import MediaThumbnail from "./media-thumbnail";

export const instant = false;
type Point = { label: string; total: number };
type Metrics = { profiles: number; media: number; upvotes: number; downvotes: number; popular: { id: string; caption: string; score: number; ratings: number }[]; activity: Point[]; outcomes: Point[]; models: Point[]; providers: Point[]; chains: Point[] };
const card = "rounded-3xl border-2 border-[#d5c586] bg-[#fff8e8] p-5";

function Chart({ title, points, dates = false }: { title: string; points: Point[]; dates?: boolean }) {
  const max = Math.max(1, ...points.map(({ total }) => total));
  return <section className={card}>
    <h2 className="display mb-4 text-2xl font-black">{title}</h2>
    {points.length ? <ul className="grid gap-2 text-sm">{points.map(({ label, total }) =>
      <li key={label} className="grid grid-cols-[minmax(4rem,2fr)_3fr_auto] items-center gap-2">
        <span className="break-words" title={label}>{dates ? label.slice(5) : label}</span>
        <span className="h-3 rounded bg-[#eee3b7]" aria-hidden="true"><span className="block h-full rounded bg-[#657344]" style={{ width: `${total / max * 100}%` }} /></span>
        <strong>{total}</strong>
      </li>)}</ul> : <p className="text-sm text-[#68764d]">No records yet.</p>}
  </section>;
}

export default async function AdminPage() {
  const user = await requireAdmin();
  const db = adminClient();
  const { data, error } = await db.rpc("humor_admin_metrics");
  const metrics = data as Metrics | null;
  const popularIds = metrics?.popular.map(item => item.id) ?? [];
  const images = popularIds.length
    ? await db.from("generations").select("id,image_path").in("id", popularIds)
    : null;
  const imagePaths = new Map(images?.data?.map(row => [row.id, row.image_path]));
  const storage = db.storage.from("memes");
  return <main className="min-h-screen p-6 sm:p-10"><div className="mx-auto max-w-7xl">
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm text-[#68764d]">{user.email}</p><h1 className="display text-5xl font-black">Cat-alyst control room</h1></div>
      <AuthButton signedIn />
    </header>
    {error && <p role="alert" className="mb-5 rounded-xl bg-[#fff0ed] p-4 text-red-900">Dashboard metrics could not load. {error.message}</p>}
    {metrics && <>
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {([["Profiles", metrics.profiles], ["AI creations", metrics.media], ["Upvotes", metrics.upvotes], ["Downvotes", metrics.downvotes]] as const).map(([label, value]) =>
          <div key={label} className={card}><p className="font-bold text-[#68764d]">{label}</p><p className="display mt-1 text-4xl font-black">{value.toLocaleString("en-US")}</p></div>)}
      </section>
      <div className="mt-5 grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        <Chart title="Media created · last 14 days (UTC)" points={metrics.activity} dates />
        <section className={card}><h2 className="display mb-4 text-2xl font-black">Most popular media</h2>
          {images?.error && <p role="status" className="mb-2 text-sm text-red-900">Thumbnails could not load.</p>}
          {metrics.popular.length ? <ol className="space-y-3 text-sm">{metrics.popular.map(item => {
            const path = imagePaths.get(item.id);
            return <li key={item.id} className="flex items-start gap-3 border-b border-[#eee3b7] pb-2">
              <MediaThumbnail url={path ? storage.getPublicUrl(path).data.publicUrl : null} />
              <div className="min-w-0"><strong>{item.score} points · {item.ratings} ratings</strong><p className="line-clamp-2 break-words">{item.caption}</p></div>
            </li>;
          })}</ol> : <p className="text-sm text-[#68764d]">No rated media yet.</p>}
        </section>
        <Chart title="Request outcomes" points={metrics.outcomes} />
        <Chart title="Media by model" points={metrics.models} />
        <Chart title="Responses by provider" points={metrics.providers} />
        <Chart title="Requests by chain" points={metrics.chains} />
      </div>
    </>}
    <DataManager />
    <ImageManager />
  </div></main>;
}
