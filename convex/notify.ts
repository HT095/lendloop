import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { canonical, sign } from "./lib/hmac";

// Backoff between attempts: 30 s, 2 min, 10 min. After the last one the event is "failed"
// and shows up in the admin view.
const BACKOFF_MS = [30_000, 120_000, 600_000];
export const OUTBOUND_PATH = "/lendloop/loan-event";

export const sendLoanEvent = internalAction({
  args: { loanId: v.id("loans"), event: v.string(), attempt: v.number() },
  handler: async (ctx, { loanId, event, attempt }) => {
    const key = `notify:${loanId}:${event}`;
    const payload = await ctx.runQuery(internal.automation.loanEventPayload, { loanId, event });
    if (!payload) return;

    const url = process.env.N8N_LOAN_EVENT_WEBHOOK_URL;
    let error: string | null = null;
    if (!url) {
      error = "N8N_LOAN_EVENT_WEBHOOK_URL is not set";
    } else {
      const body = JSON.stringify({ ...payload, idempotencyKey: key });
      const timestamp = String(Date.now());
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lendloop-timestamp": timestamp,
            "x-lendloop-signature": await sign(canonical(timestamp, "POST", OUTBOUND_PATH, body)),
          },
          body,
        });
        if (!res.ok) error = `n8n responded ${res.status}`;
      } catch (e) {
        error = `network error: ${(e as Error).message}`;
      }
    }

    if (!error) {
      await ctx.runMutation(internal.automation.record, { key, kind: "request_notification", status: "sent", loanId });
      return;
    }
    const retry = url && attempt <= BACKOFF_MS.length;
    await ctx.runMutation(internal.automation.record, {
      key,
      kind: "request_notification",
      status: retry ? "pending" : "failed",
      loanId,
      detail: `attempt ${attempt}: ${error}`,
    });
    if (retry) {
      await ctx.scheduler.runAfter(BACKOFF_MS[attempt - 1], internal.notify.sendLoanEvent, { loanId, event, attempt: attempt + 1 });
    }
  },
});
