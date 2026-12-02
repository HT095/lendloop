import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verifyRequest } from "./lib/hmac";

const http = httpRouter();

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

function parse(body: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(body);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Daily reminder workflow: fetch overdue loans (signed GET). */
http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    if ((await verifyRequest(request)) === null) return json({ error: "invalid signature" }, 401);
    return json(await ctx.runQuery(internal.automation.overdueLoans, {}));
  }),
});

/** Daily reminder workflow: write back the result for one loan. Idempotent per loan per day. */
http.route({
  path: "/n8n/reminder-status",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await verifyRequest(request);
    if (body === null) return json({ error: "invalid signature" }, 401);
    const b = parse(body);
    const key = b?.idempotencyKey;
    const status = b?.status;
    if (typeof key !== "string" || !/^overdue:[a-z0-9]+:\d{4}-\d{2}-\d{2}$/.test(key) || (status !== "sent" && status !== "failed")) {
      return json({ error: "expected { idempotencyKey: 'overdue:<loanId>:<date>', status: 'sent' | 'failed' }" }, 400);
    }
    const result = await ctx.runMutation(internal.automation.record, {
      key,
      kind: "overdue_reminder",
      status,
      loanId: key.split(":")[1],
      detail: typeof b?.detail === "string" ? b.detail : undefined,
    });
    return json({ ok: true, ...result });
  }),
});

/** n8n error workflow: make failed executions visible in the app. */
http.route({
  path: "/n8n/workflow-error",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await verifyRequest(request);
    if (body === null) return json({ error: "invalid signature" }, 401);
    const b = parse(body);
    const executionId = String(b?.executionId ?? "");
    if (!executionId) return json({ error: "executionId required" }, 400);
    await ctx.runMutation(internal.automation.record, {
      key: `wferr:${executionId}`,
      kind: "workflow_error",
      status: "failed",
      detail: `${String(b?.workflow ?? "workflow")}: ${String(b?.message ?? "unknown error")}`,
    });
    return json({ ok: true });
  }),
});

export default http;
