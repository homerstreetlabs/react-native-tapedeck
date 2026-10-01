import type { Event } from '../../constants';
import type { EventPayloadByEvent } from './EventPayloadByEvent';

/**
 * The listener type `addEventListener` takes for event `T`. Events without
 * a payload get a listener with no arguments.
 *
 * A listener may return a promise. A rejection is caught so it never
 * surfaces as an unhandled promise rejection, and in development it is
 * logged as a warning. The player does not wait for the promise to settle.
 */
export type PlayerEventListener<T extends Event> =
  EventPayloadByEvent[T] extends never
    ? () => void | Promise<void>
    : (event: EventPayloadByEvent[T]) => void | Promise<void>;
