const array = (value) => (Array.isArray(value) ? value : []);

function entityId(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'object') return String(value);
  return String(value.id ?? value.iid ?? value.number ?? value.pullRequestId ?? value.key ?? value.title ?? value.name ?? '');
}

function personId(value) {
  if (typeof value !== 'object' || value === null) return String(value ?? '');
  return String(value.username ?? value.login ?? value.nickname ?? value.display_name ?? value.name ?? value.id ?? '');
}

function labelName(value) {
  if (typeof value !== 'object' || value === null) return String(value ?? '');
  return String(value.name ?? value.title ?? value.id ?? '');
}

function providerChanges(provider, issue) {
  if (issue.changeRequests || issue.change_requests) return issue.changeRequests ?? issue.change_requests;
  if (provider === 'gitlab') return issue.mergeRequests ?? issue.merge_requests ?? issue.mrs;
  if (provider === 'github') return issue.pullRequests ?? issue.pull_requests ?? issue.prs;
  if (provider === 'bitbucket' || provider === 'azure') return issue.pullRequests ?? issue.pull_requests ?? issue.prs;
  return issue.mrs ?? issue.prs;
}

// Provider states → open | merged | closed: GitLab `opened`, Bitbucket
// `fulfilled`/`declined`, Azure DevOps `active`/`completed`/`abandoned`.
const STATES = { opened: 'open', active: 'open', fulfilled: 'merged', completed: 'merged', declined: 'closed', abandoned: 'closed', superseded: 'closed' };

export function changeState(value) {
  const state = String(value.state ?? value.status ?? 'open').toLowerCase();
  if (value.merged === true || value.merged_at || state === 'merged') return 'merged';
  return STATES[state] ?? state;
}

const branchOf = (ref) => (typeof ref === 'string' ? ref.replace(/^refs\/heads\//, '') : ref);

function adaptChangeRequest(value = {}) {
  return {
    ...value,
    id: entityId(value),
    sourceBranch: value.sourceBranch ?? value.source_branch ?? value.head?.ref ?? value.source?.branch?.name ?? branchOf(value.sourceRefName) ?? value.from,
    targetBranch: value.targetBranch ?? value.target_branch ?? value.base?.ref ?? value.destination?.branch?.name ?? branchOf(value.targetRefName) ?? value.to,
    state: changeState(value),
    commits: array(value.commits),
    files: array(value.files ?? value.diff_files)
  };
}

function adaptIssue(provider, issue = {}) {
  const requirements = issue.requirementIds ?? issue.requirement_ids ?? issue.requirements ?? issue.requisitos;
  const criteria = issue.acceptanceCriteria ?? issue.acceptance_criteria ?? issue.aceite;
  return {
    ...issue,
    id: entityId(issue),
    milestone: entityId(issue.milestone ?? issue.milestoneId ?? issue.milestone_id),
    requirementIds: array(requirements).map(entityId).filter(Boolean),
    labels: array(issue.labels).map(labelName).filter(Boolean),
    assignees: array(issue.assignees ?? issue.assignedTo ?? issue.assigned_to).map(personId).filter(Boolean),
    column: issue.column ?? issue.coluna ?? issue.boardColumn?.name ?? issue.board_column?.name,
    columnHistory: array(issue.columnHistory ?? issue.column_history ?? issue.workflowHistory),
    changeRequests: array(providerChanges(provider, issue)).map(adaptChangeRequest),
    acceptanceCriteria: array(criteria)
  };
}

export function adaptProviderInput(raw = {}) {
  const provider = String(raw.provider ?? 'local').toLowerCase();
  return { ...raw, provider, issues: array(raw.issues).map((issue) => adaptIssue(provider, issue)) };
}
