import AuthButton from "@/components/auth-button";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";

export const instant = false;
export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return <main className="min-h-screen px-6 py-20 text-center">
    <h1 className="display text-5xl font-black">Cat-alyst Admin</h1>
    <p className="mx-auto mt-5 max-w-lg text-[#68764d]">Manage profiles, AI creations, and community ratings.</p>
    {error && <p role="alert" className="mt-5 text-red-800">{error}</p>}
    <div className="mt-8 flex justify-center gap-4">
      {user && <Link className="rounded-full border-2 border-[#435020] px-5 py-3 font-bold" href="/admin">Open dashboard</Link>}
      <AuthButton signedIn={!!user} />
    </div>
  </main>;
}
