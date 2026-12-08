import type { Metadata } from "next";
import { Suspense } from "react";
import { sampleInfo } from "@/lib/aps/populate";
import { readSession } from "@/lib/aps/session";
import { Checks } from "./checks";

export const metadata: Metadata = { title: "ACC connection", robots: { index: false } };
export const maxDuration = 300; // server actions here walk ACC folder trees one call at a time

export default function AdminPage({ searchParams }: PageProps<"/admin">) {
  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <h1 className="condensed text-5xl font-semibold tracking-tight">ACC connection</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Checks the Autodesk platform behavior Plat depends on, sets up community projects and publishes the plan
        library to Forma, against your hub, with your Autodesk sign-in. Use a throwaway folder for the checks: they create attributes and upload a test file.
      </p>
      <Suspense fallback={<p className="mt-8 text-graphite">Checking your sign-in.</p>}>
        <Status searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Status({ searchParams }: { searchParams: PageProps<"/admin">["searchParams"] }) {
  const sp = await searchParams;
  const authError = Array.isArray(sp.auth_error) ? sp.auth_error[0] : sp.auth_error;
  const session = await readSession();
  const link = "underline decoration-npblue decoration-2 underline-offset-4";
  return (
    <>
      {authError && (
        <p role="alert" className="mt-8 border-l-4 border-ink bg-trace px-4 py-3">
          Sign-in didn&apos;t complete. Autodesk said: {authError}
        </p>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-4 border-y border-ink py-4">
        {session ? (
          <>
            <p>Signed in to Autodesk as <span className="font-semibold">{session.user ?? "your account"}</span>.</p>
            <a href="/api/auth/logout" className={`text-sm ${link}`}>Sign out</a>
          </>
        ) : (
          <>
            <p>Sign in with your Autodesk account to run the checks.</p>
            {/* A plain link: the sign-in is a full-page redirect through Autodesk, not a client-side navigation. */}
            <a href="/api/auth/login" className="inline-flex h-11 items-center bg-ink px-6 font-medium text-paper hover:bg-graphite">
              Sign in with Autodesk
            </a>
          </>
        )}
      </div>
      {session && <Checks sample={sampleInfo} />}
    </>
  );
}
