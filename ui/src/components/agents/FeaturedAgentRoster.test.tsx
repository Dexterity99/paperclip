import type { Agent } from "@paperclipai/shared";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { FeaturedAgentRoster } from "./FeaturedAgentRoster";

vi.mock("@/lib/router", () => ({
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
vi.mock("../StatusBadge", () => ({ AgentStatusBadge: () => null }));

function agent(name: string, order?: number, status: Agent["status"] = "idle"): Agent {
  return {
    id: name, name, companyId: "company", urlKey: name.toLowerCase().replaceAll(" ", "-"),
    role: "general", status, title: null, icon: null, reportsTo: null, capabilities: null,
    adapterType: "process", adapterConfig: {}, runtimeConfig: {},
    budgetMonthlyCents: 0, spentMonthlyCents: 0, permissions: { canCreateAgents: false },
    pauseReason: null, pausedAt: null, lastHeartbeatAt: null,
    createdAt: new Date(0), updatedAt: new Date(0),
    metadata: { rosterSurface: order !== undefined, rosterOrder: order },
  };
}

it("orders featured agents by metadata and hides other agents", () => {
  const agents = [
    agent("Runtime Owner", 20), agent("Publishing Team", 10),
    agent("Supporting Agent"), agent("Retired", 1, "terminated"),
    agent("Waiting", 2, "pending_approval"),
  ];
  const html = renderToStaticMarkup(<FeaturedAgentRoster agents={agents} />);
  expect(html).toMatch(/Publishing Team.*Runtime Owner/);
  expect(html).not.toMatch(/Supporting Agent|Retired|Waiting/);
});

it("omits the section when no agent is featured", () => {
  expect(renderToStaticMarkup(<FeaturedAgentRoster agents={[agent("Other")]} />)).toBe("");
});
