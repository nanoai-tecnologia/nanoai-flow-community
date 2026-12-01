// One file's symbols seen from inside (spec 007, C4, RF-C4-7, RF-C4-9): the
// closure of a symbol in its file and whether module-level code uses it. A
// line belongs to the smallest symbols holding it: a member's body is its
// own, not its class's.

const SIZES = new WeakMap();

// line → size of the smallest symbol holding it, built once per view.
function innermost(view) {
  if (SIZES.has(view)) return SIZES.get(view);
  const sizes = new Map();
  for (const [, , start, end] of view.symbols) for (let line = start; line <= end; line += 1) sizes.set(line, Math.min(sizes.get(line) ?? Infinity, end - start));
  SIZES.set(view, sizes);
  return sizes;
}

const holds = (view, symbol, line) => line >= symbol[2] && line <= symbol[3] && innermost(view).get(line) === symbol[3] - symbol[2];

/** Symbols of `view` whose body (transitively) uses `start`. */
export function closure(view, start) {
  const names = new Set([start[0]]);
  for (let grew = true; grew;) {
    grew = false;
    for (const symbol of view.symbols) {
      if (names.has(symbol[0])) continue;
      if (![...names].some((name) => view.refs(name).some((line) => holds(view, symbol, line)))) continue;
      names.add(symbol[0]);
      grew = true;
    }
  }
  return view.symbols.filter((symbol) => names.has(symbol[0]));
}

/** True when a symbol of `group` is used by module-level code (runs at import). */
export function topLevelUse(view, group) {
  return group.some((symbol) => view.refs(symbol[0]).some((line) => !innermost(view).has(line)));
}
