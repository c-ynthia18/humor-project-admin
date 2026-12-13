export default function AuthButton({ signedIn = false }: { signedIn?: boolean }) {
  const className = "inline-block rounded-full bg-[#435020] px-5 py-3 font-bold text-[#fff8e8]";
  return signedIn
    ? <form method="post" action="/auth/sign-out"><button className={className}>Sign out</button></form>
    : <a href="/auth/sign-in" className={className}>Sign in with Google</a>;
}
