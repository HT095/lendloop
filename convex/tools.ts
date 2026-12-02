import { ConvexError, v } from "convex/values";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { category, condition } from "./schema";
import { getCurrentUser, requireUser } from "./lib/auth";
import { today } from "./lib/dates";

const ACTIVE = new Set(["requested", "approved"]);

async function isOnLoan(ctx: QueryCtx, toolId: Id<"tools">, day: string) {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.some((l) => l.status === "approved" && l.startDate <= day && l.returnedAt === undefined);
}

function clean(s: string, field: string, max: number) {
  const t = s.trim();
  if (!t) throw new ConvexError(`${field} is required`);
  if (t.length > max) throw new ConvexError(`${field} must be at most ${max} characters`);
  return t;
}

/** Public page: name and category only. No owner, no description, no ids of people. */
export const publicList = query({
  args: {},
  handler: async (ctx) => {
    const day = today();
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const out: { name: string; category: Doc<"tools">["category"] }[] = [];
    for (const t of tools) {
      if (!(await isOnLoan(ctx, t._id, day))) out.push({ name: t.name, category: t.category });
    }
    return out;
  },
});

/** Signed-in board: all tools with availability, optional category filter. */
export const list = query({
  args: { category: v.optional(category) },
  handler: async (ctx, args) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    const day = today();
    const tools = args.category
      ? await ctx.db.query("tools").withIndex("by_category", (q) => q.eq("category", args.category!)).collect()
      : await ctx.db.query("tools").order("desc").take(500);
    return await Promise.all(
      tools.map(async (t) => {
        const owner = await ctx.db.get(t.ownerId);
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          ownerName: owner?.name ?? "Neighbor",
          trustedLender: owner?.trustedLender ?? false,
          isMine: t.ownerId === me._id,
          onLoan: await isOnLoan(ctx, t._id, day),
        };
      }),
    );
  },
});

export const mine = query({
  args: {},
  handler: async (ctx) => {
    const me = await getCurrentUser(ctx);
    if (!me) return null;
    return await ctx.db.query("tools").withIndex("by_owner", (q) => q.eq("ownerId", me._id)).collect();
  },
});

const toolFields = {
  name: v.string(),
  category,
  condition,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, a) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id,
      name: clean(a.name, "Name", 80),
      category: a.category,
      condition: a.condition,
      description: clean(a.description, "Description", 500),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...a }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool || tool.ownerId !== me._id) throw new ConvexError("You can only edit your own listings");
    await ctx.db.patch(toolId, {
      name: clean(a.name, "Name", 80),
      category: a.category,
      condition: a.condition,
      description: clean(a.description, "Description", 500),
    });
  },
});

/** Owners delete their own listings; admins can remove any listing. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Listing not found");
    if (tool.ownerId !== me._id && me.role !== "admin") {
      throw new ConvexError("You can only delete your own listings");
    }
    const loans = await ctx.db.query("loans").withIndex("by_tool", (q) => q.eq("toolId", toolId)).collect();
    if (me.role !== "admin" && loans.some((l) => l.status === "approved" && l.returnedAt === undefined)) {
      throw new ConvexError("Mark the active loan as returned before deleting");
    }
    for (const l of loans) {
      if (ACTIVE.has(l.status)) await ctx.db.patch(l._id, { status: "cancelled", updatedAt: Date.now() });
    }
    await ctx.db.delete(toolId);
  },
});
