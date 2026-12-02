import { readFileSync } from 'node:fs';
import { readReceipts } from './receipt-store.js';

// Spec 008 (09-3): export receipts as OpenTelemetry GenAI spans, so an adopter
// can ingest the engine's runs in their own observability stack. Zero-token: it
// reads receipts and maps their fields to the GenAI semantic conventions; it
// calls no model and ships nothing (the host sends the OTLP). `nanoctl receipt
// --otel` prints OTLP/JSON (ResourceSpans) on stdout.

const SCHEMA = 'https://opentelemetry.io/schemas/1.30.0';
const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const ms = (iso) => Date.parse(iso || '') || 0;

// OTLP attribute value: int for whole numbers, double otherwise, else string.
function value(raw) {
  if (typeof raw === 'number') return Number.isInteger(raw) ? { intValue: String(raw) } : { doubleValue: raw };
  return { stringValue: String(raw) };
}

const attrs = (object) => Object.entries(object).filter(([, raw]) => raw !== null && raw !== undefined).map(([key, raw]) => ({ key, value: value(raw) }));

// One receipt → one GenAI workflow span. A failed check marks the span ERROR.
function span(receipt) {
  const tokens = receipt.usage?.tokens ?? {};
  const at = String(ms(receipt.createdAt) * 1_000_000);
  return {
    name: `invoke_workflow ${receipt.issue ?? receipt.receiptId}`, kind: 1,
    startTimeUnixNano: at, endTimeUnixNano: at,
    attributes: attrs({
      'gen_ai.operation.name': 'invoke_agent', 'gen_ai.request.model': (receipt.usage?.models ?? [])[0] ?? null,
      'gen_ai.usage.input_tokens': tokens.input ?? null, 'gen_ai.usage.output_tokens': tokens.output ?? null,
      'gen_ai.usage.cache_read_input_tokens': tokens.cacheRead ?? null,
      'nano.receipt_id': receipt.receiptId, 'nano.issue': receipt.issue ?? null, 'nano.status': receipt.status,
      'nano.turns': receipt.turns ?? receipt.usage?.turns ?? null, 'nano.state_id': receipt.stateId ?? null,
      'nano.tools_hash': receipt.harness?.toolsHash ?? null, 'nano.cost_usd': receipt.usage?.cost?.amount ?? null
    }),
    status: { code: receipt.status === 'passed' ? 1 : 2 }
  };
}

/** OTLP/JSON ResourceSpans for every receipt (OpenTelemetry GenAI). */
export async function receiptOtel(root) {
  const receipts = await readReceipts(root);
  const resource = { attributes: attrs({ 'service.name': 'nano-flow', 'telemetry.sdk.name': 'nano-flow', 'telemetry.sdk.version': VERSION }) };
  const scopeSpans = [{ scope: { name: 'nano-flow', version: VERSION }, spans: receipts.map(span), schemaUrl: SCHEMA }];
  return { status: receipts.length ? 'built' : 'skipped', count: receipts.length, resourceSpans: [{ resource, scopeSpans, schemaUrl: SCHEMA }] };
}
