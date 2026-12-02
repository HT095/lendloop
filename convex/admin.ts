import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin } from "./lib/auth";
import { today } from "./lib/dates";

export const allLoans = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me || me.role !== "admin") return null;
    const loans = await ctx.db.query("loans").order("desc").take(200);
    const day = today();
    return await Promise.all(
      loans.map(async (l) => {
        const [tool, borrower, lender] = await Promise.all([ctx.db.get(l.toolId), ctx.db.get(l.borrowerId), ctx.db.get(l.lenderId)]);
        return {
          _id: l._id,
          toolName: tool?.name ?? "Removed listing",
          borrowerName: borrower?.name ?? "Neighbor",
          lenderName: lender?.name ?? "Neighbor",
          lenderId: l.lenderId,
          lenderTrusted: lender?.trustedLender ?? false,
          startDate: l.startDate,
          endDate: l.endDate,
          status: l.status,
          overdue: l.status === "approved" && l.returnedAt === undefined && l.endDate < day,
        };
      }),
    );
  },
});

/** Failed automation runs, so nothing fails silently. */
export const failedAutomations = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me || me.role !== "admin") return null;
    const rows = await ctx.db.query("automationEvents").withIndex("by_status", (q) => q.eq("status", "failed")).order("desc").take(50);
    return rows.map((r) => ({ _id: r._id, kind: r.kind, key: r.key, attempts: r.attempts, detail: r.detail, at: r.updatedAt }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});
