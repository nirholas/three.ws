/**
 * How well a model drives the agent. Size and VRAM are poor proxies for this.
 *
 * `agent_tier` comes from the catalog. When three.ws Forge's own eval suite has
 * been run against the model, the measured pass rate is shown with it; anything
 * else is marked as an estimate.
 */

export type AgentTier = 'excellent' | 'solid' | 'limited'

export interface AgentGradeInput {
  agent_tier?:   string | null
  agent_score?:  number | null   // 0..1, three.ws Forge's eval suite
  agent_note?:   string | null
  agent_source?: string | null   // 'measured' | 'estimate'
}

export interface AgentGrade {
  label:     string
  className: string
  title:     string
}

const TIERS: Record<AgentTier, { label: string; className: string }> = {
  excellent: { label: 'Agent: excellent', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400' },
  solid:     { label: 'Agent: solid',     className: 'border-amber-500/30 bg-amber-500/10 text-amber-400' },
  limited:   { label: 'Agent: limited',   className: 'border-zinc-600/40 bg-zinc-600/10 text-zinc-400' },
}

export function agentGrade(m: AgentGradeInput | null | undefined): AgentGrade | null {
  const tier = m?.agent_tier as AgentTier | undefined
  if (!tier || !(tier in TIERS)) return null
  const { label, className } = TIERS[tier]

  const measured = m?.agent_source === 'measured' && typeof m?.agent_score === 'number'
  const score = measured ? `${Math.round((m!.agent_score as number) * 100)}% on three.ws Forge's tool-calling suite` : null
  const title = [score ?? 'Estimated from published benchmarks, not measured in three.ws Forge', m?.agent_note]
    .filter(Boolean)
    .join(' · ')

  return { label: measured ? `${label} (${Math.round((m!.agent_score as number) * 100)}%)` : label, className, title }
}
