"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { useUser } from "@clerk/nextjs";
import { api } from "../../convex/_generated/api";
import Browse from "./Browse";
import MyListings from "./MyListings";
import LoanList from "./LoanList";
import AdminPanel from "./AdminPanel";

type Tab = "browse" | "listings" | "requests" | "incoming" | "admin";

export default function AppView() {
  const store = useMutation(api.users.store);
  const me = useQuery(api.users.me);
  const { user } = useUser();
  const [tab, setTab] = useState<Tab>("browse");
  const displayName = user?.firstName ?? undefined;

  useEffect(() => {
    store({ displayName }).catch(() => {});
  }, [store, displayName]);

  if (!me) return <p className="text-stone-400">Loading…</p>;

  const tabs: [Tab, string][] = [
    ["browse", "All tools"],
    ["listings", "My listings"],
    ["requests", "My requests"],
    ["incoming", "Incoming requests"],
    ...(me.role === "admin" ? ([["admin", "Admin"]] as [Tab, string][]) : []),
  ];

  return (
    <div>
      <nav className="mb-6 flex flex-wrap gap-1 border-b border-stone-200">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === key ? "border-emerald-700 font-medium text-emerald-800" : "border-transparent text-stone-500 hover:text-stone-800"}`}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === "browse" && <Browse isAdmin={me.role === "admin"} />}
      {tab === "listings" && <MyListings />}
      {tab === "requests" && <LoanList mode="borrower" />}
      {tab === "incoming" && <LoanList mode="lender" />}
      {tab === "admin" && me.role === "admin" && <AdminPanel />}
    </div>
  );
}
