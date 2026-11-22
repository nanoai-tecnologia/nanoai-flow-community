// Usage data shared by the usage unit tests and the receipt parity tests: a
// normalized usage.json, a price table and a host transcript whose content must
// never reach a receipt.

export const SENTINEL = 'SEGREDO-SENTINELA-NAO-PODE-VAZAR';
export const USAGE = { models: ['model-a'], turns: 14, toolCalls: 31, tokens: { input: 41000, output: 6200, cacheRead: 390000, cacheWrite: 22000 } };
export const PRICING = 'currency: USD\nmodels:\n  model-a:\n    input: 3.00\n    output: 15.00\n    cacheRead: 0.30\n    cacheWrite: 3.75\n';

export function transcriptLines() {
  const assistant = (id, model, usage, content) => ({ type: 'assistant', message: { id, role: 'assistant', model, usage, content } });
  return [
    { type: 'user', message: { role: 'user', content: `pedido com ${SENTINEL}` } },
    assistant('m1', 'model-a', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 }, [{ type: 'text', text: SENTINEL }]),
    assistant('m1', 'model-a', { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 50 }, [{ type: 'tool_use', name: 'x', input: { path: SENTINEL } }]),
    assistant('m2', 'model-b', { input_tokens: 200, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, [{ type: 'tool_use' }, { type: 'tool_use' }]),
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: SENTINEL }] } }
  ].map((line) => JSON.stringify(line)).join('\n') + '\nlinha-que-nao-e-json\n';
}
