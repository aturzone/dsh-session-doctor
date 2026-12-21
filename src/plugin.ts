/**
 * Model-facing `session_doctor` tool: scans stored session generations and reports
 * reader-incompatible signatures without modifying any file.
 * @module dsh-session-doctor/plugin
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { formatReport, scanSessions } from './scan.ts'

export const name = 'session-doctor'
export const inject = ['tools']

/**
 * Register the diagnostics tool.
 * @param ctx - Plugin context with the tool registry.
 */
export function apply(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'session_doctor',
    description:
      'Scan stored Harness session logs for reader-incompatible turn/step/scope signatures '
      + 'and report the affected sessions. Read-only: never modifies session files.',
    parameters: {
      sessionsRoot: {
        type: 'string',
        description: 'Absolute path to a sessions root, workspace bucket or single session. Defaults to $DSH_HOME/sessions.',
      },
      allGenerations: {
        type: 'boolean',
        description: 'Include retained older generations. By default only the highest version per session is scanned.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute({ sessionsRoot, allGenerations }) {
      const result = await scanSessions({ sessionsRoot, allGenerations })
      return formatReport(result)
    },
  }))
}
