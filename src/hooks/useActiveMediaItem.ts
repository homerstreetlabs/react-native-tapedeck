import type { Track } from '../interfaces/Track';
import { useActiveTrack } from './useActiveTrack';

/**
 * Returns the currently-active media item (the {@link Track} you queued)
 * and re-renders whenever the active item changes — including when
 * stream-driven metadata edits the active item in place.
 *
 * Functionally identical to {@link useActiveTrack}. The "MediaItem"
 * naming mirrors the term used by Android's Media3 and iOS's
 * MPMediaItem, and is the recommended hook for new code; `useActiveTrack`
 * is kept as an alias.
 */
export const useActiveMediaItem = (): Track | undefined => useActiveTrack();
