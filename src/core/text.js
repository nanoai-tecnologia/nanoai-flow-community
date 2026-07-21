export function slug(text) {
  return String(text ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

export function nextSequential(names, pattern, width) {
  const max = names.filter((name) => pattern.test(name)).reduce((acc, name) => Math.max(acc, parseInt(name, 10)), 0);
  return String(max + 1).padStart(width, '0');
}
