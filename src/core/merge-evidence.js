// Spec 008 05-3 (receipt mais útil). Merge evidence binds the host's merge
// approval to the engine's verifiable tree state: who approved the change and
// at which `stateId`/`headSha` the receipt was judged. The engine never merges
// (that stays human, on the host — RNF-03); it only records the binding, from
// its own receipt plus the SCM's change-request read (provider-neutral).

export function approversOf(reviews) {
  const latest = new Map();
  for (const review of reviews ?? []) {
    if (review?.author && review.state !== 'COMMENTED') latest.set(review.author, String(review.state).toUpperCase());
  }
  return [...latest].filter(([, state]) => state === 'APPROVED').map(([author]) => author).sort();
}

export function mergeEvidence(receipt, changeRequest) {
  if (!receipt) return null;
  const base = { issue: receipt.issue ?? null, receiptId: receipt.receiptId ?? null, stateId: receipt.stateId ?? null, headSha: receipt.headSha ?? null };
  if (!changeRequest) return { ...base, changeRequest: null, note: 'sem change-request ligado à issue no SCM' };
  const state = String(changeRequest.state ?? '').toUpperCase();
  return {
    ...base,
    changeRequest: changeRequest.number ?? null,
    state: state || null,
    merged: state === 'MERGED',
    reviewDecision: changeRequest.reviewDecision ?? null,
    approvedBy: approversOf(changeRequest.reviews)
  };
}

// The change-request the SCM status links to this issue (by issueIds), if any.
export function changeRequestForIssue(status, issue) {
  const crs = status?.changeRequests ?? [];
  return crs.find((cr) => (cr.issueIds ?? []).map(String).includes(String(issue))) ?? null;
}
