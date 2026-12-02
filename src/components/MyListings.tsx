"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Doc } from "../../convex/_generated/dataModel";
import { CATEGORIES, CONDITIONS, categoryLabel, errorMessage, type Category, type Condition } from "@/lib/labels";
import { Button, Empty, inputClass } from "./ui";

export default function MyListings() {
  const tools = useQuery(api.tools.mine);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Doc<"tools"> | "new" | null>(null);
  const [error, setError] = useState("");

  return (
    <section>
      <div className="mb-4 flex justify-between">
        <h2 className="font-medium">Tools you lend</h2>
        {editing === null && <Button onClick={() => setEditing("new")}>List a tool</Button>}
      </div>
      {editing !== null && <ToolForm tool={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {tools === undefined || tools === null ? (
        <p className="text-stone-400">Loading…</p>
      ) : tools.length === 0 ? (
        <Empty>You have not listed any tools yet.</Empty>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white">
          {tools.map((t) => (
            <li key={t._id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-medium">{t.name}</p>
                <p className="text-xs text-stone-500">{categoryLabel(t.category)} · {t.condition}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setEditing(t)}>Edit</Button>
                <Button
                  variant="danger"
                  onClick={() => {
                    setError("");
                    remove({ toolId: t._id }).catch((e) => setError(errorMessage(e)));
                  }}
                >
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function ToolForm({ tool, onDone }: { tool: Doc<"tools"> | null; onDone: () => void }) {
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const [name, setName] = useState(tool?.name ?? "");
  const [category, setCategory] = useState<Category>(tool?.category ?? "power_tools");
  const [condition, setCondition] = useState<Condition>(tool?.condition ?? "good");
  const [description, setDescription] = useState(tool?.description ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const fields = { name, category, condition, description };
      if (tool) await update({ toolId: tool._id, ...fields });
      else await create(fields);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mb-6 space-y-3 rounded-xl border border-stone-200 bg-white p-4">
      <input className={inputClass} placeholder="Name, e.g. Cordless drill" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} required />
      <div className="flex gap-2">
        <select className={inputClass} value={category} onChange={(e) => setCategory(e.target.value as Category)}>
          {CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className={inputClass} value={condition} onChange={(e) => setCondition(e.target.value as Condition)}>
          {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <textarea className={inputClass} rows={3} placeholder="Short description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} required />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>{tool ? "Save" : "List tool"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  );
}
