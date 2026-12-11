// Minimal shim for @earendil-works/pi-agent-core imports in community extensions.
export class Agent {
  state: Record<string, unknown> = {}
  constructor(initial?: Record<string, unknown>) {
    if (initial) this.state = { ...initial }
  }
}
