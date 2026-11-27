// Text that comes from outside the engine (CI job names and logs, issues, PR
// titles, review bodies, failure signatures) is data: it goes out on one line,
// cut, and quoted where it meets engine prose, never as a sentence the agent
// could take as an instruction. Anyone can open a public issue.

const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g;

export function clipText(text, max = 200) {
  const value = String(text ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

/** Quoted, single-line, cut: «…». */
export const cite = (text, max = 80) => `«${clipText(text, max).replace(/[«»]/g, '"')}»`;

/** The item with its free-text fields cut and the `untrusted` mark. */
export const untrusted = (item, fields, max = 200) => ({
  ...item,
  ...Object.fromEntries(fields.filter((field) => item[field] != null).map((field) => [field, clipText(item[field], max)])),
  untrusted: true
});
