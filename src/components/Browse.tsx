"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CATEGORIES, categoryLabel, errorMessage, type Category } from "@/lib/labels";
import { Badge, Button, Empty, inputClass } from "./ui";

export default function Browse({ isAdmin }: { isAdmin: boolean }) {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const [requesting, setRequesting] = useState<Id<"tools"> | null>(null);
  const remove = useMutation(api.tools.remove);
  const [error, setError] = useState("");

  return (
    <section>
      <div className="mb-4 flex flex-wrap gap-2">
        <Chip active={category === ""} onClick={() => setCategory("")}>All</Chip>
        {CATEGORIES.map(([key, label]) => (
          <Chip key={key} active={category === key} onClick={() => setCategory(key)}>{label}</Chip>
        ))}
      </div>
      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {tools === undefined || tools === null ? (
        <p className="text-stone-400">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>No tools in this category yet.</Empty>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {tools.map((t) => (
            <li key={t._id} className="rounded-xl border border-stone-200 bg-white p-4">
              <div className="mb-1 flex items-start justify-between gap-2">
                <h3 className="font-medium">{t.name}</h3>
                {t.onLoan ? <Badge tone="amber">On loan</Badge> : <Badge tone="green">Available</Badge>}
              </div>
              <p className="mb-2 text-sm text-stone-600">{t.description}</p>
              <p className="mb-3 text-xs text-stone-500">
                {categoryLabel(t.category)} · {t.condition} · by {t.isMine ? "you" : t.ownerName}
                {t.trustedLender && <span className="ml-1 text-emerald-700">· Trusted Lender</span>}
              </p>
              {!t.isMine &&
                (requesting === t._id ? (
                  <RequestForm toolId={t._id} onDone={() => setRequesting(null)} />
                ) : (
                  <Button variant="ghost" onClick={() => setRequesting(t._id)}>Request to borrow</Button>
                ))}
              {isAdmin && !t.isMine && (
                <Button
                  variant="danger"
                  className="ml-2"
                  onClick={() => {
                    setError("");
                    remove({ toolId: t._id }).catch((e) => setError(errorMessage(e)));
                  }}
                >
                  Remove (admin)
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-3 py-1 text-sm ${active ? "bg-emerald-700 text-white" : "bg-white text-stone-600 ring-1 ring-stone-200 hover:bg-stone-100"}`}
    >
      {children}
    </button>
  );
}

function RequestForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request({ toolId, startDate, endDate });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-stone-500">From
          <input type="date" min={today} value={startDate} onChange={(e) => setStart(e.target.value)} className={inputClass} required />
        </label>
        <label className="flex-1 text-xs text-stone-500">To
          <input type="date" min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} className={inputClass} required />
        </label>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>Send request</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
