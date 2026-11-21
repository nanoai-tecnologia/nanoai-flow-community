// Capacity formula v1 (spec 006, api-contract). Pure: same inputs, same advice,
// so the limits are testable with fixed numbers instead of the live machine.
//
//   reserveMb        = max(0.20 * totalMb, 2048)
//   usableMb         = max(0, freeMb - reserveMb)
//   cpuFree          = max(0, 0.75 - busyPct/100) * cores
//   maxHeavyCommands = max(1, min(floor(cpuFree / cpuPerHeavy), floor(usableMb / memPerHeavy)))
//   maxSessions      = max(1, floor(usableMb / avgSessionMb)), then the human
//                      cap (3–4 supervised sessions) and the provider cap
//   maxSubagents     = max(1, min(8, machineSessions * 2)), then the provider cap
//   ollamaParallel   = max(1, floor((usableMb - model.memory_mb) / kv_mb_per_slot))

export const DEFAULTS = {
  cpuPerHeavy: 2, memPerHeavyMb: 600, avgSessionMb: 250, supervisedCap: 4,
  sessionRequestsPerMinute: 10, sessionTokensPerMinute: 50000, kvMbPerSlot: 512
};

const number = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

export function reserveFor(totalMb) {
  return Math.max(Math.round(0.2 * totalMb), 2048);
}

// The human cap accepts 3–4: above that a person only half supervises,
// whatever the hardware (blueprint P6).
export function supervisedCap(config = {}) {
  return Math.min(4, Math.max(3, Math.floor(number(config.supervised_sessions_cap, DEFAULTS.supervisedCap))));
}

// Provider quota as a second ceiling. Undeclared: no ceiling, but the advice
// says so instead of pretending the provider has no limit.
export function providerSessions(limits) {
  if (!limits || typeof limits !== 'object') return null;
  const caps = [];
  if (number(limits.requests_per_minute)) caps.push(Math.floor(limits.requests_per_minute / number(limits.session_requests_per_minute, DEFAULTS.sessionRequestsPerMinute)));
  if (number(limits.tokens_per_minute)) caps.push(Math.floor(limits.tokens_per_minute / number(limits.session_tokens_per_minute, DEFAULTS.sessionTokensPerMinute)));
  return caps.length ? Math.max(1, Math.min(...caps)) : null;
}

function heavyAdvice(input, usableMb, cpuPerHeavy) {
  const cpuFree = Math.max(0, 0.75 - input.busyPct / 100) * input.cores;
  const byCpu = Math.floor(cpuFree / cpuPerHeavy);
  const byMemory = Math.floor(usableMb / input.memPerHeavyMb);
  const value = Math.max(1, Math.min(byCpu, byMemory));
  const limit = byCpu <= byMemory ? `CPU (75% de ${input.cores} núcleos, ${cpuPerHeavy} por execução)` : `memória (~${input.memPerHeavyMb} MB por execução)`;
  return { value, why: `limitado pela ${limit}` };
}

function sessionAdvice(machine, avgSessionMb, human, provider) {
  const options = [{ value: Math.max(1, machine), cap: 'máquina', why: `memória livre acima da reserva / ~${avgSessionMb} MB por sessão` }, { value: human, cap: 'humano', why: `até ${human} sessões supervisionadas` }];
  if (provider !== null) options.push({ value: provider, cap: 'provedor', why: 'cota/rate limit declarado do provedor' });
  const chosen = options.reduce((best, option) => (option.value < best.value ? option : best));
  const note = provider === null ? '; limite do provedor não considerado (declare resources.provider_limits)' : '';
  return { value: chosen.value, cap: chosen.cap, why: `teto ${chosen.cap}: ${chosen.why}${note}` };
}

function subagentAdvice(machine, provider) {
  const local = Math.max(1, Math.min(8, machine * 2));
  if (provider !== null && provider < local) return { value: provider, cap: 'provedor', why: 'teto provedor: subagent consome a mesma cota das sessões' };
  const note = provider === null ? '; limite do provedor não considerado' : '';
  return { value: local, cap: 'máquina', why: `subagent é limitado por rede/cota; custo local baixo${note}` };
}

export function localModelAdvice(model, usableMb) {
  if (!model || typeof model !== 'object' || !number(model.memory_mb)) return null;
  // KV cache grows linearly with the context: ~0.125 MB per token is the order
  // of magnitude of a 7–8B model in fp16 with grouped-query attention.
  const fromContext = number(model.context_tokens) ? Math.ceil(model.context_tokens * 0.125) : null;
  const kv = number(model.kv_mb_per_slot, fromContext ?? DEFAULTS.kvMbPerSlot);
  const value = Math.max(1, Math.floor((usableMb - model.memory_mb) / kv));
  const env = typeof model.parallel_env === 'string' ? model.parallel_env : 'OLLAMA_NUM_PARALLEL';
  const estimated = number(model.kv_mb_per_slot) ? '' : ' (KV estimado; declare kv_mb_per_slot)';
  return { env, value, why: `(${usableMb} MB utilizáveis - ${model.memory_mb} MB do modelo) / ${kv} MB por slot${estimated}; o engine só recomenda` };
}

export function recommend(input) {
  const config = input.config ?? {};
  const reserveMb = reserveFor(input.totalMb);
  const usableMb = Math.max(0, input.freeMb - reserveMb);
  const avgSessionMb = number(input.avgSessionMb, number(config.avg_session_mb, DEFAULTS.avgSessionMb));
  const machineSessions = Math.floor(usableMb / avgSessionMb);
  const provider = providerSessions(config.provider_limits);
  const heavy = heavyAdvice({ ...input, memPerHeavyMb: number(input.memPerHeavyMb, DEFAULTS.memPerHeavyMb) }, usableMb, number(config.cpu_per_heavy, DEFAULTS.cpuPerHeavy));
  return {
    reserveMb, usableMb,
    recommend: {
      maxSessions: sessionAdvice(machineSessions, avgSessionMb, supervisedCap(config), provider),
      maxSubagents: subagentAdvice(machineSessions, provider),
      maxHeavyCommands: number(config.max_heavy_commands) ? { value: Math.floor(config.max_heavy_commands), why: 'fixado em resources.max_heavy_commands' } : heavy
    },
    localModel: localModelAdvice(config.local_model, usableMb)
  };
}

// Slot total for the semaphore, recomputed at each acquisition without a
// sampling pause (acquiring a free slot must take < 50 ms): `busyPct` comes from
// the instant reading of cpu-reading.js, null when there is none. What the
// current holders already use (memory and CPU) is added back: the load read
// now includes them, and counting them twice would shrink the queue for nothing.
export function slotTotal({ totalMb, freeMb, cores, busyWeight = 0, busyPct = null, config = {}, memPerHeavyMb }) {
  if (number(config.max_heavy_commands)) return Math.floor(config.max_heavy_commands);
  const perHeavy = number(memPerHeavyMb, DEFAULTS.memPerHeavyMb);
  const cpuPerHeavy = number(config.cpu_per_heavy, DEFAULTS.cpuPerHeavy);
  const usableMb = Math.max(0, freeMb + busyWeight * perHeavy - reserveFor(totalMb));
  const busyCores = typeof busyPct === 'number' ? Math.max(0, (busyPct / 100) * cores - busyWeight * cpuPerHeavy) : 0;
  const byCpu = Math.floor(Math.max(0, 0.75 * cores - busyCores) / cpuPerHeavy);
  return Math.max(1, Math.min(byCpu, Math.floor(usableMb / perHeavy)));
}
