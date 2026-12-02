"""Generates the n8n workflow JSON files in n8n/. Secrets are read from n8n env vars at
runtime ($env.*), so nothing secret ends up in the exported JSON."""
import json, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / "n8n"
ERROR_WF_ID = "LendLoopErrorWF1"

SIGN_HELPER = r"""
const crypto = require('crypto');
const secret = $env.LENDLOOP_SHARED_SECRET;
if (!secret || secret.length < 32) throw new Error('LENDLOOP_SHARED_SECRET is not set');
const signed = (method, path, body = '') => {
  const ts = String(Date.now());
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${method}.${path}.${body}`).digest('hex');
  return { ts, sig };
};
""".strip()

def node(name, type_, version, params, pos, **extra):
    n = {"parameters": params, "name": name, "type": type_, "typeVersion": version, "position": pos, "id": name.lower().replace(" ", "-").replace("(", "").replace(")", "")}
    n.update(extra)
    return n

def code(name, js, pos, mode=None, **extra):
    p = {"jsCode": js}
    if mode: p["mode"] = mode
    return node(name, "n8n-nodes-base.code", 2, p, pos, **extra)

def http(name, method, path, pos, body_expr=None):
    p = {
        "method": method,
        "url": "={{ $env.LENDLOOP_CONVEX_SITE_URL }}" + path,
        "sendHeaders": True,
        "headerParameters": {"parameters": [
            {"name": "x-lendloop-timestamp", "value": "={{ $json.ts }}"},
            {"name": "x-lendloop-signature", "value": "={{ $json.sig }}"},
        ]},
        "options": {"timeout": 15000},
    }
    if body_expr:
        p.update({"sendBody": True, "contentType": "raw", "rawContentType": "application/json", "body": body_expr})
    return node(name, "n8n-nodes-base.httpRequest", 4.2, p, pos, retryOnFail=True, maxTries=3, waitBetweenTries=5000)

def conn(*pairs):
    c = {}
    for src, dst, *idx in pairs:
        out = idx[0] if idx else 0
        main = c.setdefault(src, {"main": []})["main"]
        while len(main) <= out: main.append([])
        main[out].append({"node": dst, "type": "main", "index": 0})
    return c

def workflow(name, nodes, connections, wf_id=None, error_wf=True):
    wf = {"name": name, "nodes": nodes, "connections": connections, "active": False,
          "settings": {"executionOrder": "v1", "saveDataErrorExecution": "all", "saveDataSuccessExecution": "none"},
          "pinData": {}, "tags": []}
    if error_wf: wf["settings"]["errorWorkflow"] = ERROR_WF_ID
    if wf_id: wf["id"] = wf_id
    return wf

# 1. Request notification ---------------------------------------------------------------
verify = r"""
const crypto = require('crypto');
const secret = $env.LENDLOOP_SHARED_SECRET;
if (!secret || secret.length < 32) throw new Error('LENDLOOP_SHARED_SECRET is not set');
const item = $input.first();
const headers = item.json.headers || {};
const ts = String(headers['x-lendloop-timestamp'] || '');
const sig = String(headers['x-lendloop-signature'] || '');
// Verify against the exact bytes Convex signed (raw body), not a re-serialized object.
const raw = item.binary && item.binary.data
  ? Buffer.from(item.binary.data.data, 'base64').toString('utf8')
  : JSON.stringify(item.json.body);
const fresh = Number.isFinite(Number(ts)) && Math.abs(Date.now() - Number(ts)) <= 5 * 60 * 1000;
const expected = crypto.createHmac('sha256', secret).update(`${ts}.POST./lendloop/loan-event.${raw}`).digest('hex');
const valid = fresh && sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
if (!valid) return [{ json: { valid: false } }];

const p = JSON.parse(raw);
// Keep only the fields the message needs.
return [{ json: {
  valid: true,
  idempotencyKey: p.idempotencyKey,
  event: p.event,
  toolName: p.toolName,
  startDate: p.startDate,
  endDate: p.endDate,
  to: { name: p.recipient && p.recipient.name, email: p.recipient && p.recipient.email },
} }];
""".strip()

notify = r"""
// Mock channel: logs the message. Swap this node for Send Email / Slack / Discord.
// Static data remembers delivered keys, so a retried webhook does not notify twice.
const seen = $getWorkflowStaticData('global');
seen.keys = seen.keys || [];
const n = $input.first().json;
if (seen.keys.includes(n.idempotencyKey)) return [{ json: { ok: true, duplicate: true } }];

const lines = {
  requested: `${n.to.name}, a neighbor asked to borrow your ${n.toolName} from ${n.startDate} to ${n.endDate}.`,
  cancelled: `${n.to.name}, the request for your ${n.toolName} (${n.startDate} to ${n.endDate}) was withdrawn.`,
  approved: `${n.to.name}, your request for the ${n.toolName} was approved. Pick-up from ${n.startDate}, return by ${n.endDate}.`,
  declined: `${n.to.name}, your request for the ${n.toolName} was declined this time.`,
  returned: `${n.to.name}, thanks for returning the ${n.toolName}.`,
};
const message = lines[n.event];
if (!message) throw new Error(`Unknown event: ${n.event}`);
console.log(`[LendLoop notification] to=${n.to.email || '(no email)'} :: ${message}`);

seen.keys.push(n.idempotencyKey);
if (seen.keys.length > 1000) seen.keys = seen.keys.slice(-1000);
return [{ json: { ok: true, duplicate: false } }];
""".strip()

if_valid = {"conditions": {"options": {"caseSensitive": True, "leftValue": "", "typeValidation": "strict"},
    "conditions": [{"id": "valid-check", "leftValue": "={{ $json.valid }}", "rightValue": True,
                    "operator": {"type": "boolean", "operation": "true", "singleValue": True}}],
    "combinator": "and"}, "options": {}}

wf1 = workflow("LendLoop: Request notification", [
    node("Loan event webhook", "n8n-nodes-base.webhook", 2,
         {"httpMethod": "POST", "path": "lendloop-loan-event", "responseMode": "responseNode", "options": {"rawBody": True}},
         [0, 0], webhookId="lendloop-loan-event"),
    code("Verify signature", verify, [220, 0]),
    node("Valid?", "n8n-nodes-base.if", 2, if_valid, [440, 0]),
    code("Send notification (mock)", notify, [660, -100]),
    node("Respond 200", "n8n-nodes-base.respondToWebhook", 1.1,
         {"respondWith": "json", "responseBody": "={{ JSON.stringify($json) }}", "options": {"responseCode": 200}}, [880, -100]),
    node("Respond 401", "n8n-nodes-base.respondToWebhook", 1.1,
         {"respondWith": "json", "responseBody": "{\"error\":\"invalid signature\"}", "options": {"responseCode": 401}}, [660, 100]),
], conn(("Loan event webhook", "Verify signature"), ("Verify signature", "Valid?"),
        ("Valid?", "Send notification (mock)", 0), ("Valid?", "Respond 401", 1),
        ("Send notification (mock)", "Respond 200")), wf_id="LendLoopNotifyWF1")

# 2. Overdue reminders ------------------------------------------------------------------
sign_fetch = SIGN_HELPER + "\nreturn [{ json: signed('GET', '/n8n/overdue-loans') }];"
split = r"""
const { runDate, loans } = $input.first().json;
return (loans || []).map((l) => ({ json: { ...l, runDate } }));
""".strip()
remind = r"""
// Mock channel: logs the reminder. Swap for Send Email / Slack / Discord.
const l = $json;
try {
  const days = l.daysOverdue === 1 ? '1 day' : `${l.daysOverdue} days`;
  console.log(`[LendLoop reminder] to=${l.borrower.email || '(no email)'} :: ${l.borrower.name}, the ${l.toolName} was due back on ${l.endDate} (${days} ago). Please return it to its owner.`);
  return { json: { idempotencyKey: l.idempotencyKey, status: 'sent' } };
} catch (e) {
  return { json: { idempotencyKey: l.idempotencyKey, status: 'failed', detail: String(e.message).slice(0, 200) } };
}
""".strip()
sign_writeback = SIGN_HELPER + r"""
const body = JSON.stringify({ idempotencyKey: $json.idempotencyKey, status: $json.status, detail: $json.detail });
return { json: { body, ...signed('POST', '/n8n/reminder-status', body) } };
""".rstrip()

wf2 = workflow("LendLoop: Overdue reminders", [
    node("Every day 09:00", "n8n-nodes-base.scheduleTrigger", 1.2, {"rule": {"interval": [{"triggerAtHour": 9}]}}, [0, 0]),
    node("Run now", "n8n-nodes-base.manualTrigger", 1, {}, [0, 160]),
    code("Sign fetch", sign_fetch, [220, 0]),
    http("Fetch overdue loans", "GET", "/n8n/overdue-loans", [440, 0]),
    code("One item per loan", split, [660, 0]),
    code("Send reminder (mock)", remind, [880, 0], mode="runOnceForEachItem"),
    code("Sign write-back", sign_writeback, [1100, 0], mode="runOnceForEachItem"),
    http("Write reminder status", "POST", "/n8n/reminder-status", [1320, 0], body_expr="={{ $json.body }}"),
], conn(("Every day 09:00", "Sign fetch"), ("Run now", "Sign fetch"), ("Sign fetch", "Fetch overdue loans"), ("Fetch overdue loans", "One item per loan"),
        ("One item per loan", "Send reminder (mock)"), ("Send reminder (mock)", "Sign write-back"),
        ("Sign write-back", "Write reminder status")), wf_id="LendLoopRemindWF")

# 3. Error workflow ---------------------------------------------------------------------
sign_err = SIGN_HELPER + r"""
const e = $input.first().json;
const body = JSON.stringify({
  executionId: String((e.execution && e.execution.id) || `manual-${Date.now()}`),
  workflow: (e.workflow && e.workflow.name) || 'unknown',
  message: String((e.execution && e.execution.error && e.execution.error.message) || 'unknown error').slice(0, 200),
});
return [{ json: { body, ...signed('POST', '/n8n/workflow-error', body) } }];
"""
wf3 = workflow("LendLoop: Error handler", [
    node("On workflow error", "n8n-nodes-base.errorTrigger", 1, {}, [0, 0]),
    code("Sign error report", sign_err.strip(), [220, 0]),
    http("Report to LendLoop", "POST", "/n8n/workflow-error", [440, 0], body_expr="={{ $json.body }}"),
], conn(("On workflow error", "Sign error report"), ("Sign error report", "Report to LendLoop")),
   wf_id=ERROR_WF_ID, error_wf=False)

for fname, wf in [("1-request-notification.json", wf1), ("2-overdue-reminders.json", wf2), ("0-error-handler.json", wf3)]:
    (OUT / fname).write_text(json.dumps(wf, indent=2) + "\n")
    print("wrote", fname)
