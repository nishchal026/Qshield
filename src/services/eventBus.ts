import { DomainEventSchema, type DomainEvent, type DomainEventType } from '../contracts/index.js';
import type { Logger } from '../middleware/logger.js';
import type { EventBus } from './boundaries.js';

type Handler = (event: DomainEvent) => Promise<void>;

/**
 * In-process EventBus. Every published event is validated against DomainEventSchema (invalid events throw).
 * Delivery: synchronous fan-out to current subscribers, at-most-once, in-memory only. Events are NOT persisted:
 * anything published while no subscriber is registered, or before a restart, is lost. A failing handler is logged
 * (event id/type only) and does not affect other handlers or the publisher.
 */
export class InMemoryEventBus implements EventBus {
  private readonly handlers = new Map<DomainEventType, Set<Handler>>();

  constructor(private readonly logger?: Logger) {}

  async publish(event: DomainEvent): Promise<void> {
    const parsed = DomainEventSchema.safeParse(event);
    if (!parsed.success) throw new TypeError('Invalid domain event');
    const handlers = [...(this.handlers.get(parsed.data.event_type) ?? [])];
    await Promise.all(handlers.map(async (h) => {
      try {
        await h(parsed.data);
      } catch (err) {
        this.logger?.error('event_handler_failed', {
          event_id: parsed.data.event_id,
          event_type: parsed.data.event_type,
          error_name: err instanceof Error ? err.name : 'unknown',
        });
      }
    }));
  }

  subscribe<T extends DomainEventType>(
    type: T, handler: (event: Extract<DomainEvent, { event_type: T }>) => Promise<void>,
  ): () => void {
    const set = this.handlers.get(type) ?? new Set<Handler>();
    this.handlers.set(type, set);
    const h = handler as Handler;
    set.add(h);
    return () => { set.delete(h); };
  }
}
