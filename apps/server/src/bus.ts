import type { BoardEvent } from '@kanban/shared';

type Meta = 'id' | 'clientId' | 'mutationId';
export type EventInput = BoardEvent extends infer E
  ? E extends BoardEvent
    ? Omit<E, Meta>
    : never
  : never;
export type Origin = { clientId: string | null; mutationId: string | null };
type Listener = (e: BoardEvent) => void;

/** In-process fan-out. ponytail: single instance only; Postgres LISTEN/NOTIFY to scale out. */
export class EventBus {
  private lastId = 0;
  readonly listeners = new Set<Listener>();

  /** Stamps the next id. Exposed so a per-connection event (board.resync) shares the sequence. */
  stamp(input: EventInput, origin: Origin): BoardEvent {
    return { ...input, ...origin, id: ++this.lastId } as BoardEvent;
  }

  publish(input: EventInput, origin: Origin): void {
    const event = this.stamp(input, origin);
    for (const l of this.listeners) l(event);
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}
