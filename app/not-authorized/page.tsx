import AuthButton from "@/components/auth-button";

export default function NotAuthorized() {
  return <main className="grid min-h-screen place-items-center p-6 text-center"><div>
    <h1 className="display text-4xl font-black">Admin access only</h1>
    <p className="my-6 text-[#68764d]">This Google account requires superadmin approval. Sign out to choose another account.</p>
    <AuthButton signedIn />
  </div></main>;
}
