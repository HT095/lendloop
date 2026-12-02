"use client";

import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { errorMessage, timeAgo } from "@/lib/labels";
import { Badge, Button, Empty } from "./ui";

const STATUS_TONE = { requested: "blue", approved: "green", declined: "stone", cancelled: "stone", returned: "stone" } as const;
const ACTIVITY_LABEL = { request_notification: "Notification", overdue_reminder: "Reminder", workflow_error: "Automation error" } as const;

export default function LoanList({ mode }: { mode: "borrower" | "lender" }) {
  const loans = useQuery(mode === "borrower" ? api.loans.myRequests : api.loans.incoming);
  const decide = useMutation(api.loans.decide);
  const cancel = useMutation(api.loans.cancel);
  const markReturned = useMutation(api.loans.markReturned);
  const [error, setError] = useState("");

  const run = (fn: () => Promise<unknown>) => {
    setError("");
    fn().catch((e) => setError(errorMessage(e)));
  };

  if (loans === undefined || loans === null) return <p className="text-stone-400">Loading…</p>;
  if (loans.length === 0) {
    return <Empty>{mode === "borrower" ? "You have not requested anything yet." : "No requests for your tools yet."}</Empty>;
  }

  return (
    <section>
      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      <ul className="space-y-3">
        {loans.map((l) => (
          <li key={l._id} className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{l.toolName}</p>
                <p className="text-sm text-stone-500">
                  {mode === "borrower" ? `from ${l.lenderName}` : `requested by ${l.borrowerName}`} · {l.startDate} → {l.endDate}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {l.overdue && <Badge tone="red">Overdue</Badge>}
                <Badge tone={STATUS_TONE[l.status]}>{l.status}</Badge>
              </div>
            </div>
            <Actions mode={mode} loanId={l._id} status={l.status} run={run} decide={decide} cancel={cancel} markReturned={markReturned} />
            {l.activity.length > 0 && (
              <p className="mt-2 text-xs text-stone-400">
                {l.activity
                  .map((a) => `${ACTIVITY_LABEL[a.kind]} ${a.status === "sent" ? "sent" : a.status} ${timeAgo(a.at)}`)
                  .join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type Mut<A> = (args: A) => Promise<unknown>;

function Actions(p: {
  mode: "borrower" | "lender";
  loanId: Id<"loans">;
  status: string;
  run: (fn: () => Promise<unknown>) => void;
  decide: Mut<{ loanId: Id<"loans">; approve: boolean }>;
  cancel: Mut<{ loanId: Id<"loans"> }>;
  markReturned: Mut<{ loanId: Id<"loans"> }>;
}) {
  const { mode, loanId, status, run } = p;
  if (mode === "lender" && status === "requested") {
    return (
      <div className="mt-3 flex gap-2">
        <Button onClick={() => run(() => p.decide({ loanId, approve: true }))}>Approve</Button>
        <Button variant="ghost" onClick={() => run(() => p.decide({ loanId, approve: false }))}>Decline</Button>
      </div>
    );
  }
  if (mode === "lender" && status === "approved") {
    return (
      <div className="mt-3">
        <Button variant="ghost" onClick={() => run(() => p.markReturned({ loanId }))}>Mark as returned</Button>
      </div>
    );
  }
  if (mode === "borrower" && status === "requested") {
    return (
      <div className="mt-3">
        <Button variant="ghost" onClick={() => run(() => p.cancel({ loanId }))}>Cancel request</Button>
      </div>
    );
  }
  return null;
}
