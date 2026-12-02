"use client";

import { SignInButton, UserButton } from "@clerk/nextjs";
import { Authenticated, AuthLoading, Unauthenticated, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { categoryLabel } from "@/lib/labels";
import AppView from "@/components/AppView";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-4xl px-5 py-8">
      <header className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">LendLoop</h1>
          <p className="text-stone-500">Borrow what you need. Lend what you don&apos;t.</p>
        </div>
        <Authenticated>
          <UserButton />
        </Authenticated>
      </header>
      <AuthLoading>
        <p className="text-stone-400">Loading…</p>
      </AuthLoading>
      <Unauthenticated>
        <PublicView />
      </Unauthenticated>
      <Authenticated>
        <AppView />
      </Authenticated>
    </main>
  );
}

function PublicView() {
  const tools = useQuery(api.tools.publicList);
  return (
    <section>
      <div className="mb-6 flex items-center justify-between gap-4 rounded-xl border border-stone-200 bg-white p-5">
        <p className="text-stone-600">Neighbors list tools they are happy to lend. Sign in to lend or borrow.</p>
        <SignInButton mode="modal">
          <button className="shrink-0 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800">
            Sign in to lend or borrow
          </button>
        </SignInButton>
      </div>
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wide text-stone-500">Available now</h2>
      {tools === undefined ? (
        <p className="text-stone-400">Loading…</p>
      ) : tools.length === 0 ? (
        <p className="text-stone-500">No tools listed yet.</p>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
          {tools.map((t, i) => (
            <li key={i} className="flex items-center justify-between px-4 py-3">
              <span>{t.name}</span>
              <span className="text-sm text-stone-500">{categoryLabel(t.category)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
