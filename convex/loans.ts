import { ConvexError, v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { getCurrentUser, requireUser } from "./lib/auth";
import { assertDate, daysBetween, overlaps, today } from "./lib/dates";

const MAX_LOAN_DAYS = 30;

/** Queue the request-notification webhook. The action runs after this mutation commits. */
async function notify(ctx: MutationCtx, loanId: Id<"loans">, event: string) {
  await ctx.scheduler.runAfter(0, internal.notify.sendLoanEvent, { loanId, event, attempt: 1 });
}

async function present(ctx: QueryCtx, loan: Doc<"loans">) {
  const [tool, borrower, lender] = await Promise.all([
    ctx.db.get(loan.toolId),
    ctx.db.get(loan.borrowerId),
    ctx.db.get(loan.lenderId),
  ]);
  const activity = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
    .order("desc")
    .take(5);
  return {
    _id: loan._id,
    toolName: tool?.name ?? "Removed listing",
    borrowerName: borrower?.name ?? "Neighbor",
    lenderName: lender?.name ?? "Neighbor",
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    overdue: loan.status === "approved" && loan.returnedAt === undefined && loan.endDate < today(),
    activity: activity.map((a) => ({ kind: a.kind, status: a.status, at: a.updatedAt })),
  };
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const loans = await ctx.db.query("loans").withIndex("by_borrower", (q) => q.eq("borrowerId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => present(ctx, l)));
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const loans = await ctx.db.query("loans").withIndex("by_lender", (q) => q.eq("lenderId", me._id)).order("desc").collect();
    return await Promise.all(loans.map((l) => present(ctx, l)));
  },
});

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    assertDate(startDate, "Start date");
    assertDate(endDate, "End date");
    if (startDate < today()) throw new ConvexError("Start date cannot be in the past");
    if (endDate < startDate) throw new ConvexError("End date must be on or after the start date");
    if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
      throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days`);
    }
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Listing not found");
    if (tool.ownerId === me._id) throw new ConvexError("You cannot borrow your own tool");

    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
    if (loans.some((l) => l.borrowerId === me._id && l.status === "requested")) {
      throw new ConvexError("You already have a pending request for this tool");
    }
    if (loans.some((l) => l.status === "approved" && l.returnedAt === undefined && overlaps(startDate, endDate, l.startDate, l.endDate))) {
      throw new ConvexError("The tool is already lent out for those dates");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      borrowerId: me._id,
      lenderId: tool.ownerId,
      startDate,
      endDate,
      status: "requested",
      updatedAt: Date.now(),
    });
    await notify(ctx, loanId, "requested");
    return loanId;
  },
});

/** Lender approves or declines a pending request on their own tool. */
export const decide = mutation({
  args: { loanId: v.id("loans"), approve: v.boolean() },
  handler: async (ctx, { loanId, approve }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.lenderId !== me._id) throw new ConvexError("You can only act on requests for your own tools");
    if (loan.status !== "requested") throw new ConvexError("This request was already handled");

    if (approve) {
      const others = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", loan.toolId)).collect();
      const clash = others.some(
        (l) => l._id !== loanId && l.status === "approved" && l.returnedAt === undefined && overlaps(loan.startDate, loan.endDate, l.startDate, l.endDate),
      );
      if (clash) throw new ConvexError("Another approved loan overlaps these dates");
    }
    const status = approve ? "approved" : "declined";
    await ctx.db.patch(loanId, { status, updatedAt: Date.now() });
    await notify(ctx, loanId, status);
  },
});

/** Borrower withdraws their own pending request. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.borrowerId !== me._id) throw new ConvexError("You can only cancel your own requests");
    if (loan.status !== "requested") throw new ConvexError("Only pending requests can be cancelled");
    await ctx.db.patch(loanId, { status: "cancelled", updatedAt: Date.now() });
    await notify(ctx, loanId, "cancelled");
  },
});

/** Lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan || loan.lenderId !== me._id) throw new ConvexError("Only the lender can mark a loan as returned");
    if (loan.status !== "approved") throw new ConvexError("Only approved loans can be returned");
    const now = Date.now();
    await ctx.db.patch(loanId, { status: "returned", returnedAt: now, updatedAt: now });
    await notify(ctx, loanId, "returned");
  },
});
