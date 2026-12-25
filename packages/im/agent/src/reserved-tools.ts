export const RESERVED_TOOL_NAME_PREFIXES = [
  'internal_',
];

export const RESERVED_TOOL_NAMES = [
  'read_file',
  'write_file',
  'edit_file',
  'list_dir',
  'glob',
  'grep',
  'bash',
  'web_search',
  'web_fetch',
  'todo_read',
  'todo_write',
  'announcement_draft',
  'session_event_create',
  'rule_draft',
  'change_draft',
  'discover',
  'load_tool',
  'load_skill',
  'use_capability',
  'ask_user',
  'user_profile',
  // ADR 0048 collaboration tools (collaboration/contracts.ts).
  'agents',
  'ask',
  'delegate',
  'tell',
  'follow_up',
  'board_read',
  'board_write',
  'cancel_delegation',
  'escalate',
  'schedule_list',
  'schedule_add',
  'schedule_preview',
  'schedule_update',
  'schedule_remove',
  'schedule_pause',
  'schedule_resume',
];

/** `source` of the runtime's own control tools (discover, load_tool, ...): they only change what is loaded. */
export const RUNTIME_CONTROL_TOOL_SOURCE = 'builtin:agent-runtime';
