// Which agent may do what in Roblox Studio. Pure rules, tested in test/core.test.js.

/** Documentation and listing tools: harmless whatever the window. */
export const FREE = new Set(['list_roblox_studios', 'list_roblox_skills', 'get_roblox_skill', 'get_best_practices', 'http_get', 'search_asset', 'submit_feedback', 'store_image', 'wait_job_finished']);
/** Reads the project's place without disturbing another agent. */
const READ = new Set(['get_studio_state', 'get_console_output', 'script_read', 'script_grep', 'script_search', 'search_game_tree', 'inspect_instance', 'get_permissions', 'list_plugin_guis', 'list_plugin_actions']);

/** The user may have registered Studio under any name: its tools are also known by their studio_id. */
export function studioTool(toolName, input) {
  const m = /^mcp__(.+?)__(\w+)$/.exec(toolName ?? '');
  return m && (/studio/i.test(m[1]) || input?.studio_id !== undefined && m[1] !== 'bwo') ? m[2] : null;
}

/**
 * @returns { deny: reason } | { take: boolean } — take: this agent now holds Studio.
 */
export function decide({ tool, studioId, linked, holder, pane }) {
  if (FREE.has(tool)) return { take: false };
  if (!linked) return { deny: "Aucune place Roblox Studio ouverte n'est reliée à ce projet. Demande à l'utilisateur d'ouvrir sa place et de la relier dans l'onglet « Mon jeu », et continue sans Studio en attendant." };
  if (studioId !== linked.id) return { deny: `Ce studio_id n'est pas celui de ce projet. Utilise studio_id="${linked.id}" (${linked.name}).` };
  if (READ.has(tool)) return { take: false };
  if (holder && holder.id !== pane.id) return { deny: `Studio est occupé par l'agent « ${holder.name} ». Avance sur ce qui ne demande pas Studio et réessaie plus tard.` };
  return { take: true };
}
