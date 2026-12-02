/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { canonical, sign } from "./lib/hmac";

const modules = import.meta.glob("./**/*.ts");
const SECRET = "test-secret-that-is-long-enough-0123456789";

beforeEach(() => {
  vi.stubEnv("N8N_SHARED_SECRET", SECRET);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-10T09:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  const t = convexTest(schema, modules);
  const as = async (sub: string, role: "admin" | "user" = "user") => {
    const user = t.withIdentity({ subject: sub, givenName: sub, email: `${sub}@example.com` });
    const id = await user.mutation(api.users.store, {});
    if (role === "admin") await t.mutation(internal.users.setRole, { email: `${sub}@example.com`, role });
    return { user, id };
  };
  const alice = await as("alice");
  const bob = await as("bob");
  const admin = await as("root", "admin");
  const toolId = await alice.user.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V with two batteries",
  });
  return { t, alice, bob, admin, toolId };
}

describe("listings", () => {
  test("public list exposes only name and category", async () => {
    const { t } = await setup();
    const list = await t.query(api.tools.publicList, {});
    expect(list).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  test("signed-out callers get nothing from private queries", async () => {
    const { t } = await setup();
    expect(await t.query(api.tools.list, {})).toBeNull();
    await expect(t.mutation(api.tools.create, { name: "x", category: "other", condition: "good", description: "x" })).rejects.toThrow(/Sign in/);
  });

  test("users can only edit and delete their own listings", async () => {
    const { bob, toolId } = await setup();
    await expect(
      bob.user.mutation(api.tools.update, { toolId, name: "Mine now", category: "other", condition: "worn", description: "x" }),
    ).rejects.toThrow(/own listings/);
    await expect(bob.user.mutation(api.tools.remove, { toolId })).rejects.toThrow(/own listings/);
  });

  test("admin can remove any listing", async () => {
    const { t, admin, toolId } = await setup();
    await admin.user.mutation(api.tools.remove, { toolId });
    expect(await t.query(api.tools.publicList, {})).toEqual([]);
  });

  test("role cannot be self-assigned and trusted badge is admin only", async () => {
    const { bob, alice } = await setup();
    await expect(bob.user.mutation(api.admin.setTrustedLender, { userId: bob.id, trusted: true })).rejects.toThrow(/Admins only/);
    expect(await bob.user.query(api.admin.allLoans, {})).toBeNull();
    expect((await alice.user.query(api.users.me, {}))?.role).toBe("user");
  });
});

describe("loans", () => {
  test("full flow: request, approve, return", async () => {
    const { t, alice, bob, toolId } = await setup();
    const loanId = await bob.user.mutation(api.loans.request, { toolId, startDate: "2026-12-11", endDate: "2026-12-13" });
    expect((await alice.user.query(api.loans.incoming, {}))?.[0].status).toBe("requested");

    await expect(bob.user.mutation(api.loans.decide, { loanId, approve: true })).rejects.toThrow(/your own tools/);
    await alice.user.mutation(api.loans.decide, { loanId, approve: true });
    await expect(bob.user.mutation(api.loans.markReturned, { loanId })).rejects.toThrow(/Only the lender/);
    await alice.user.mutation(api.loans.markReturned, { loanId });
    expect((await bob.user.query(api.loans.myRequests, {}))?.[0].status).toBe("returned");
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });

  test("cannot borrow own tool, past dates or overlapping approved dates", async () => {
    const { t, alice, bob, admin, toolId } = await setup();
    await expect(alice.user.mutation(api.loans.request, { toolId, startDate: "2026-12-11", endDate: "2026-12-12" })).rejects.toThrow(/own tool/);
    await expect(bob.user.mutation(api.loans.request, { toolId, startDate: "2026-12-01", endDate: "2026-12-12" })).rejects.toThrow(/past/);
    await expect(bob.user.mutation(api.loans.request, { toolId, startDate: "2026-12-12", endDate: "2026-12-11" })).rejects.toThrow(/after the start/);

    const loanId = await bob.user.mutation(api.loans.request, { toolId, startDate: "2026-12-11", endDate: "2026-12-14" });
    await alice.user.mutation(api.loans.decide, { loanId, approve: true });
    await expect(admin.user.mutation(api.loans.request, { toolId, startDate: "2026-12-13", endDate: "2026-12-15" })).rejects.toThrow(/already lent/);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  });
});

describe("automation", () => {
  async function overdueSetup() {
    const s = await setup();
    const loanId = await s.bob.user.mutation(api.loans.request, { toolId: s.toolId, startDate: "2026-12-10", endDate: "2026-12-10" });
    await s.alice.user.mutation(api.loans.decide, { loanId, approve: true });
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    vi.setSystemTime(new Date("2026-12-13T09:00:00Z"));
    return { ...s, loanId };
  }

  test("overdue loans carry only what the reminder needs", async () => {
    const { t } = await overdueSetup();
    const { runDate, loans } = await t.query(internal.automation.overdueLoans, {});
    expect(runDate).toBe("2026-12-13");
    expect(loans).toHaveLength(1);
    expect(Object.keys(loans[0]).sort()).toEqual(["borrower", "daysOverdue", "endDate", "idempotencyKey", "loanId", "toolName"]);
    expect(loans[0].borrower).toEqual({ name: "bob", email: "bob@example.com" });
    expect(loans[0].daysOverdue).toBe(3);
  });

  test("reminder write-back is idempotent", async () => {
    const { t } = await overdueSetup();
    const { loans } = await t.query(internal.automation.overdueLoans, {});
    const key = loans[0].idempotencyKey;
    const first = await t.mutation(internal.automation.record, { key, kind: "overdue_reminder", status: "sent" });
    const retry = await t.mutation(internal.automation.record, { key, kind: "overdue_reminder", status: "sent" });
    expect(first.duplicate).toBe(false);
    expect(retry.duplicate).toBe(true);
    const rows = await t.run((ctx) => ctx.db.query("automationEvents").filter((q) => q.eq(q.field("kind"), "overdue_reminder")).collect());
    expect(rows).toHaveLength(1);
    // Already reminded today, so the next fetch skips it.
    expect((await t.query(internal.automation.overdueLoans, {})).loans).toHaveLength(0);
  });

  async function signed(path: string, method: string, body = "", ts = String(Date.now())) {
    return {
      method,
      body: method === "GET" ? undefined : body,
      headers: { "x-lendloop-timestamp": ts, "x-lendloop-signature": await sign(canonical(ts, method, path, body)) },
    };
  }

  test("HTTP endpoints reject bad, stale and replayed-elsewhere signatures", async () => {
    const { t } = await overdueSetup();
    expect((await t.fetch("/n8n/overdue-loans", { method: "GET" })).status).toBe(401);
    const stale = await signed("/n8n/overdue-loans", "GET", "", String(Date.now() - 10 * 60_000));
    expect((await t.fetch("/n8n/overdue-loans", stale)).status).toBe(401);
    const otherPath = await signed("/n8n/workflow-error", "GET");
    expect((await t.fetch("/n8n/overdue-loans", otherPath)).status).toBe(401);

    const ok = await t.fetch("/n8n/overdue-loans", await signed("/n8n/overdue-loans", "GET"));
    expect(ok.status).toBe(200);
    const { loans } = await ok.json();

    const body = JSON.stringify({ idempotencyKey: loans[0].idempotencyKey, status: "sent" });
    const tampered = await signed("/n8n/reminder-status", "POST", body);
    tampered.body = body.replace("sent", "failed");
    expect((await t.fetch("/n8n/reminder-status", tampered)).status).toBe(401);
    const res = await t.fetch("/n8n/reminder-status", await signed("/n8n/reminder-status", "POST", body));
    expect(await res.json()).toMatchObject({ ok: true, duplicate: false });
  });

  test("notification without a configured webhook ends as a visible failure", async () => {
    const { admin } = await overdueSetup();
    const failed = await admin.user.query(api.admin.failedAutomations, {});
    expect(failed?.length).toBeGreaterThan(0);
    expect(failed?.[0].detail).toMatch(/not set/);
  });
});
