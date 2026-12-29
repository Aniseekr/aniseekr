import { useEffect, useState } from 'react';
import { loadConnectionsSync, subscribeConnections, type AgentConnection } from './agent-store';

/** The connected assistants, seeded synchronously so the screen paints them on frame 1. */
export function useAgentConnections(): AgentConnection[] {
  const [list, setList] = useState(loadConnectionsSync);
  useEffect(() => subscribeConnections(setList), []);
  return list;
}
