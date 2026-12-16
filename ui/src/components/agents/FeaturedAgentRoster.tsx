import { AGENT_ROLE_LABELS, type Agent } from "@paperclipai/shared";
import { Link } from "@/lib/router";
import { agentUrl } from "@/lib/utils";
import { AgentStatusBadge } from "../StatusBadge";

const roleLabels = AGENT_ROLE_LABELS as Record<string, string>;
const HIDDEN_AGENT_STATUSES = new Set(["terminated", "pending_approval"]);

function getFeaturedRosterAgents(agents: Agent[]): Agent[] {
  return agents
    .filter((agent) => {
      if (HIDDEN_AGENT_STATUSES.has(agent.status)) return false;
      return agent.metadata?.rosterSurface === true;
    })
    .sort((a, b) => {
      const aOrder = typeof a.metadata?.rosterOrder === "number"
        ? a.metadata.rosterOrder
        : Number.MAX_SAFE_INTEGER;
      const bOrder = typeof b.metadata?.rosterOrder === "number"
        ? b.metadata.rosterOrder
        : Number.MAX_SAFE_INTEGER;
      return aOrder - bOrder || a.name.localeCompare(b.name);
    });
}

export function FeaturedAgentRoster({ agents: candidates }: { agents: Agent[] }) {
  const agents = getFeaturedRosterAgents(candidates);
  if (agents.length === 0) return null;

  return (
    <section className="rounded-lg border border-border bg-card p-4" aria-labelledby="featured-roster-heading">
      <div className="mb-3">
        <h2 id="featured-roster-heading" className="text-sm font-medium text-foreground">
          Featured roster
        </h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Primary operational groups and runtime owners.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {agents.map((agent) => (
          <Link
            key={agent.id}
            to={agentUrl(agent)}
            className="flex min-w-0 items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 transition-colors hover:bg-accent/50"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{agent.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {roleLabels[agent.role] ?? agent.role}
              </span>
            </span>
            <AgentStatusBadge status={agent.status} />
          </Link>
        ))}
      </div>
    </section>
  );
}
