/**
 * JSON-serializable value. Anything you put into `Track.extras` must
 * round-trip through native serialization (NSDictionary on iOS, Bundle
 * on Android) and back into JS, so it has to be one of these types —
 * functions, undefined, Dates, Maps/Sets, and class instances are not
 * supported.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };
