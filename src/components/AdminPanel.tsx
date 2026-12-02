"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { errorMessage, timeAgo } from "@/lib/labels";
import { Badge, Button, Empty } from "./ui";

export default function AdminPanel() {
  const loans = useQuery(api.admin.allLoans);
  const failed = useQuery(api.admin.failedAutomations);
  const setTrusted = useMutation(api.admin.setTrustedLender);
  const [error, setError] = useState("");

  return (
    <section className="space-y-8">
      <div>
        <h2 className="mb-3 font-medium">All loans</h2>
        {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
        {!loans ? (
          <p className="text-stone-400">Loading…</p>
        ) : loans.length === 0 ? (
          <Empty>No loans yet.</Empty>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
            <table className="w-full text-sm">
              <thead className="bg-stone-50 text-left text-stone-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Tool</th>
                  <th className="px-3 py-2 font-medium">Lender</th>
                  <th className="px-3 py-2 font-medium">Borrower</th>
                  <th className="px-3 py-2 font-medium">Dates</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {loans.map((l) => (
                  <tr key={l._id}>
                    <td className="px-3 py-2">{l.toolName}</td>
                    <td className="px-3 py-2">
                      {l.lenderName}{" "}
                      <Button
                        variant="ghost"
                        className="ml-1 !px-2 !py-0.5 text-xs"
                        onClick={() => {
                          setError("");
                          setTrusted({ userId: l.lenderId, trusted: !l.lenderTrusted }).catch((e) => setError(errorMessage(e)));
                        }}
                      >
                        {l.lenderTrusted ? "Trusted ✓" : "Mark trusted"}
                      </Button>
                    </td>
                    <td className="px-3 py-2">{l.borrowerName}</td>
                    <td className="px-3 py-2 text-stone-500">{l.startDate} → {l.endDate}</td>
                    <td className="px-3 py-2">{l.overdue ? <Badge tone="red">overdue</Badge> : <Badge>{l.status}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div>
        <h2 className="mb-3 font-medium">Failed automations</h2>
        {!failed ? (
          <p className="text-stone-400">Loading…</p>
        ) : failed.length === 0 ? (
          <Empty>No failed runs.</Empty>
        ) : (
          <ul className="divide-y divide-stone-200 rounded-xl border border-red-200 bg-white text-sm">
            {failed.map((f) => (
              <li key={f._id} className="px-4 py-2">
                <span className="font-medium">{f.kind}</span> · {f.detail} <span className="text-stone-400">({f.attempts} attempts, {timeAgo(f.at)})</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
