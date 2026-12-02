import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { daysBetween, today } from "./lib/dates";

const kind = v.union(v.literal("request_notification"), v.literal("overdue_reminder"), v.literal("workflow_error"));
const status = v.union(v.literal("pending"), v.literal("sent"), v.literal("failed"));

/**
 * Idempotent write keyed by `key`. A key that is already "sent" never changes again,
 * so retried deliveries or replayed write-backs cannot create duplicates.
 */
export const record = internalMutation({
  args: { key: v.string(), kind, status, loanId: v.optional(v.string()), detail: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const loanId = a.loanId ? ctx.db.normalizeId("loans", a.loanId) ?? undefined : undefined;
    const detail = a.detail?.slice(0, 300);
    const existing = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", a.key)).unique();
    if (existing) {
      if (existing.status === "sent") return { duplicate: true };
      await ctx.db.patch(existing._id, { status: a.status, detail, attempts: existing.attempts + 1, updatedAt: Date.now() });
      return { duplicate: false };
    }
    await ctx.db.insert("automationEvents", { key: a.key, kind: a.kind, status: a.status, loanId, detail, attempts: 1, updatedAt: Date.now() });
    return { duplicate: false };
  },
});

/** The minimum a notification needs: who to tell, which tool, which dates. */
export const loanEventPayload = internalQuery({
  args: { loanId: v.id("loans"), event: v.string() },
  handler: async (ctx, { loanId, event }) => {
    const loan = await ctx.db.get(loanId);
    if (!loan) return null;
    const tool = await ctx.db.get(loan.toolId);
    // The lender hears about new or withdrawn requests; the borrower hears about decisions.
    const recipientId = event === "requested" || event === "cancelled" ? loan.lenderId : loan.borrowerId;
    const recipient = await ctx.db.get(recipientId);
    if (!recipient) return null;
    return {
      event,
      loanId,
      toolName: tool?.name ?? "a tool",
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { name: recipient.name, email: recipient.email ?? null },
    };
  },
});

/** Overdue loans that have not yet had a successful reminder today. */
export const overdueLoans = internalQuery({
  args: {},
  handler: async (ctx) => {
    const day = today();
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", day))
      .collect();
    const out = [];
    for (const loan of loans) {
      if (loan.returnedAt !== undefined) continue;
      const key = `overdue:${loan._id}:${day}`;
      const done = await ctx.db.query("automationEvents").withIndex("by_key", (q) => q.eq("key", key)).unique();
      if (done?.status === "sent") continue;
      const [tool, borrower] = await Promise.all([ctx.db.get(loan.toolId), ctx.db.get(loan.borrowerId)]);
      if (!borrower) continue;
      out.push({
        loanId: loan._id,
        idempotencyKey: key,
        toolName: tool?.name ?? "a tool",
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, day),
        borrower: { name: borrower.name, email: borrower.email ?? null },
      });
    }
    return { runDate: day, loans: out };
  },
});
