import type { PersistedRecorderState } from "@autrilo/contracts";

export interface RecorderStateStore {
  save(state: PersistedRecorderState): Promise<void>;
  loadUnexpired(now: Date): Promise<PersistedRecorderState[]>;
  deleteExpired(now: Date): Promise<number>;
}

export class InMemoryRecorderStateStore implements RecorderStateStore {
  private readonly states = new Map<string, PersistedRecorderState>();

  async save(state: PersistedRecorderState): Promise<void> {
    this.states.set(state.session.id, structuredClone(state));
  }

  async loadUnexpired(now: Date): Promise<PersistedRecorderState[]> {
    return [...this.states.values()]
      .filter((state) => Date.parse(state.session.expiresAt) > now.getTime())
      .map((state) => structuredClone(state));
  }

  async deleteExpired(now: Date): Promise<number> {
    let deleted = 0;
    for (const [id, state] of this.states) {
      if (Date.parse(state.session.expiresAt) > now.getTime()) continue;
      this.states.delete(id);
      deleted += 1;
    }
    return deleted;
  }
}
