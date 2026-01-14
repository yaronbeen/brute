/**
 * Event Stream - The nervous system of Constellation
 * Every state change is an event. Nothing mutates directly.
 */

import { v4 as uuid } from "uuid";

export type EventType =
  | "task.created"
  | "task.claimed"
  | "task.completed"
  | "task.failed"
  | "task.blocked"
  | "task.released"
  | "worker.spawned"
  | "worker.heartbeat"
  | "worker.died"
  | "memory.stored"
  | "memory.pruned"
  | "memory.queried"
  | "claim.verified"
  | "claim.rejected"
  | "overseer.intervention"
  | "dream.started"
  | "dream.completed"
  | "validation.started"
  | "validation.completed"
  | "human.request"
  | "human.response"
  | "human.auto_approved"
  | "checkpoint.created"
  | "checkpoint.restored"
  | "model.completed"
  | "vcs.commit"
  | "vcs.pr_created"
  | "plan.created"
  | "plan.revised"
  | "*"; // Wildcard for subscribing to all events

export interface Event<T = unknown> {
  id: string;
  type: EventType;
  timestamp: number;
  source: string;
  payload: T;
  parent?: string; // Causal parent event ID
}

export type EventInput<T = unknown> = Omit<Event<T>, "id" | "timestamp">;

export type EventHandler<T = unknown> = (
  event: Event<T>,
) => void | Promise<void>;

export interface EventQueryOptions {
  since?: number;
  until?: number;
  type?: EventType[];
  source?: string;
  limit?: number;
  offset?: number;
}

export interface EventStream {
  emit<T = unknown>(event: EventInput<T>): Event<T>;
  subscribe(filter: EventType[], handler: EventHandler): () => void;
  query(opts?: EventQueryOptions): Event[];
  replay(from: number): AsyncIterable<Event>;
  getPosition(): number;
  clear(): void;
}

interface Subscription {
  id: string;
  filter: Set<EventType>;
  handler: EventHandler;
}

/**
 * In-memory EventStream implementation
 * Can be backed by SQLite for persistence
 */
export class EventStreamImpl implements EventStream {
  private events: Event[] = [];
  private subscriptions: Map<string, Subscription> = new Map();
  private position = 0;

  /**
   * Emit a new event to the stream
   */
  emit<T = unknown>(input: EventInput<T>): Event<T> {
    const event: Event<T> = {
      id: uuid(),
      timestamp: Date.now(),
      type: input.type,
      source: input.source,
      payload: input.payload,
      ...(input.parent !== undefined && { parent: input.parent }),
    };

    this.events.push(event as Event);
    this.position++;

    // Notify subscribers
    this.notifySubscribers(event as Event);

    return event;
  }

  /**
   * Subscribe to events matching the filter
   * Returns an unsubscribe function
   */
  subscribe(filter: EventType[], handler: EventHandler): () => void {
    const id = uuid();
    const subscription: Subscription = {
      id,
      filter: new Set(filter),
      handler,
    };

    this.subscriptions.set(id, subscription);

    return () => {
      this.subscriptions.delete(id);
    };
  }

  /**
   * Query historical events
   */
  query(opts: EventQueryOptions = {}): Event[] {
    let results = this.events;

    // Filter by time range
    if (opts.since !== undefined) {
      results = results.filter((e) => e.timestamp >= opts.since!);
    }
    if (opts.until !== undefined) {
      results = results.filter((e) => e.timestamp <= opts.until!);
    }

    // Filter by type
    if (opts.type && opts.type.length > 0) {
      const typeSet = new Set(opts.type);
      results = results.filter((e) => typeSet.has(e.type));
    }

    // Filter by source
    if (opts.source) {
      results = results.filter((e) => e.source === opts.source);
    }

    // Apply offset
    if (opts.offset !== undefined && opts.offset > 0) {
      results = results.slice(opts.offset);
    }

    // Apply limit
    if (opts.limit !== undefined && opts.limit > 0) {
      results = results.slice(0, opts.limit);
    }

    return results;
  }

  /**
   * Replay events from a given position
   */
  async *replay(from: number): AsyncIterable<Event> {
    const startIndex = this.events.findIndex((e) => e.timestamp >= from);
    if (startIndex === -1) return;

    for (let i = startIndex; i < this.events.length; i++) {
      const event = this.events[i];
      if (event) {
        yield event;
      }
    }
  }

  /**
   * Get current stream position (for checkpointing)
   */
  getPosition(): number {
    return this.position;
  }

  /**
   * Clear all events (mainly for testing)
   */
  clear(): void {
    this.events = [];
    this.position = 0;
  }

  /**
   * Notify all matching subscribers
   */
  private notifySubscribers(event: Event): void {
    for (const subscription of this.subscriptions.values()) {
      // Check if subscriber wants this event type
      const wantsAll = subscription.filter.has("*");
      const wantsType = subscription.filter.has(event.type);

      if (wantsAll || wantsType) {
        // Call handler asynchronously to not block emit
        Promise.resolve()
          .then(() => subscription.handler(event))
          .catch((err) => {
            console.error(`Event handler error for ${event.type}:`, err);
          });
      }
    }
  }

  /**
   * Get event count (for debugging/metrics)
   */
  get eventCount(): number {
    return this.events.length;
  }

  /**
   * Export all events (for persistence)
   */
  export(): Event[] {
    return [...this.events];
  }

  /**
   * Import events (for recovery)
   */
  import(events: Event[]): void {
    this.events = [...events];
    this.position = events.length;
  }
}

/**
 * Create a new EventStream instance
 */
export function createEventStream(): EventStream {
  return new EventStreamImpl();
}
