import type { Track } from '../interfaces/Track';
import { useActiveTrack } from './useActiveTrack';

/**
 * Returns the currently-active media item (the {@link Track} you
 * queued) and re-renders whenever it changes — including in-place
 * mutations from the stream-driven metadata merger and host-app
 * `updateMetadataForTrack` calls.
 *
 * Functionally identical to {@link useActiveTrack}; see that hook's
 * doc for the full event-subscription contract and the caveat about
 * partial merge payloads. The "MediaItem" naming mirrors Android
 * Media3's `MediaItem` and iOS `MPMediaItem`, and is the recommended
 * hook for new code. `useActiveTrack` is kept as an alias.
 */
export const useActiveMediaItem = (): Track | undefined => useActiveTrack();
