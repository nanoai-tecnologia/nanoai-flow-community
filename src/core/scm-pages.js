// `per_page`/`page` pagination (GitHub, GitLab), bounded: past MAX_PAGES the
// list is `truncated`, and a truncated CI list is never read as green.

const PER_PAGE = 100;
const MAX_PAGES = 5;
const join = (path) => (path.includes('?') ? '&' : '?');

export async function paged(client, path, pick = (data) => data) {
  const items = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = pick(await client.get(`${path}${join(path)}per_page=${PER_PAGE}&page=${page}`));
    items.push(...batch);
    if (batch.length < PER_PAGE) return { items, truncated: false };
  }
  return { items, truncated: true };
}

/** First page only, `truncated` when it came full. */
export async function firstPage(client, path, map, keep = () => true) {
  const raw = await client.get(`${path}${join(path)}per_page=${PER_PAGE}`);
  return { items: raw.filter(keep).map(map), truncated: raw.length === PER_PAGE };
}
