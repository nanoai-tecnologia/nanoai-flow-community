// Lookup tables of next.js, moved out unchanged: the CLI line of each
// suggested tool, the permissions flag it depends on and its default action class.

const flag = (value, text) => (value ? text : '');
const issueFlag = (args) => flag(args.issue, ` --issue ${args.issue}`);

export const CLI = {
  nano_start: (args) => `nanoctl start ${args.issue ?? '<issue>'}${flag(args.tier, ` --tier ${args.tier}`)}`,
  nano_run_check: (args) => `nanoctl check${issueFlag(args)}${flag(args.skipProjectCommands, ' --skip-project-commands')}`,
  nano_accept: (args) => `nanoctl accept${issueFlag(args)}`,
  nano_generate_receipt: (args) => `nanoctl receipt${issueFlag(args)}`,
  nano_rank_candidates: () => '',
  nano_create_worktree: (args) => `nanoctl worktree create ${args.type} ${args.id} ${args.title}`,
  nano_install_hooks: () => 'nanoctl hooks install',
  nano_init: () => 'nanoctl init --yes'
};

// Autonomy flag in .nano/permissions.yml that each suggested tool depends on.
export const PERMISSION = {
  nano_start: 'can_read', nano_run_check: 'can_run_safe_tasks', nano_accept: 'can_run_safe_tasks',
  nano_rank_candidates: 'can_run_safe_tasks', nano_generate_receipt: 'can_write',
  nano_install_hooks: 'can_write', nano_init: 'can_write', nano_create_worktree: 'can_write'
};

// Action class (spec 007, RF-B7-1) of each tool when the builder does not tag one.
export const ACTION = {
  nano_start: 'update_board', nano_run_check: 'rerun_checks', nano_accept: 'rerun_checks',
  nano_generate_receipt: 'record_evidence', nano_rank_candidates: 'patch_code'
};
