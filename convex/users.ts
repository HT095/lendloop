import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser } from "./lib/auth";

/** Creates or refreshes the caller's user row after sign-in. Role is never set here. */
export const store = mutation({
  // Display name from the client profile. Used only when the token has no name claim;
  // it is a label, never used for access decisions.
  args: { displayName: v.optional(v.string()) },
  handler: async (ctx, { displayName }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not signed in");
    const name = (identity.givenName ?? identity.name ?? displayName?.trim() ?? "").slice(0, 60) || "Neighbor";
    const existing = await getCurrentUser(ctx);
    if (existing) {
      if (existing.name !== name || existing.email !== identity.email) {
        await ctx.db.patch(existing._id, { name, email: identity.email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      clerkId: identity.subject,
      name,
      email: identity.email,
      role: "user",
      trustedLender: false,
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/**
 * Promote a user to admin. Internal only: run it from the Convex dashboard or CLI,
 * e.g. `npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'`.
 */
export const setRole = internalMutation({
  args: { email: v.string(), role: v.union(v.literal("admin"), v.literal("user")) },
  handler: async (ctx, { email, role }) => {
    const user = (await ctx.db.query("users").collect()).find((u) => u.email === email);
    if (!user) throw new Error("No user with that email has signed in yet");
    await ctx.db.patch(user._id, { role });
  },
});
