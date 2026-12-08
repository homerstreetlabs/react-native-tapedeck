// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
import { Player } from './Player';

import { State } from '../../src/constants/State';
import type { ActiveTrackChangedReason, Track } from '../../src/interfaces';
import { RepeatMode } from './RepeatMode';

export interface ActiveTrack {
  index: number;
  track: Track;
}

export class PlaylistPlayer extends Player {
  // TODO: use immer to make the `playlist` immutable
  protected playlist: Track[] = [];
  protected currentIndex?: number;
  protected repeatMode: RepeatMode = RepeatMode.Off;
  /** The active track as of the last `onActiveTrackChanged` call. */
  private reportedTrack?: ActiveTrack;

  protected async onStateUpdate(state: Exclude<State, State.Error>) {
    super.onStateUpdate(state);

    if (state === State.Ended) {
      await this.onTrackEnded();
    }
  }

  protected async onTrackEnded() {
    switch (this.repeatMode) {
      case RepeatMode.Track:
        if (this.currentIndex !== undefined) {
          await this.loopTo(this.currentIndex);
        }
        break;
      case RepeatMode.Playlist:
        if (this.currentIndex === this.playlist.length - 1) {
          await this.loopTo(0);
        } else {
          await this.skipToNext(undefined, 'auto');
        }
        break;
      default:
        try {
          await this.skipToNext(undefined, 'auto');
        } catch (err) {
          if ((err as Error).message !== 'playlist_exhausted') {
            throw err;
          }
          this.onPlaylistEnded();
        }
        break;
    }
  }

  protected onPlaylistEnded() {}

  /**
   * Moves to `index` after the current track ended under a repeat mode.
   * Landing back on the track that just ended is a loop: the active track
   * is unchanged, so it is reported as a `repeat` here rather than by
   * `goToIndex`, which only reports a different track.
   */
  private async loopTo(index: number) {
    const last = this.reportedTrack;
    if (
      last !== undefined &&
      last.index === index &&
      last.track === this.playlist[index]
    ) {
      this.onActiveTrackChanged(last, 'repeat');
    }
    await this.goToIndex(index, undefined, 'auto');
  }

  /** Called when the active track changes, with the previous active track. */
  protected onActiveTrackChanged(
    _last: ActiveTrack | undefined,
    _reason: ActiveTrackChangedReason
  ) {}

  /** Calls `onActiveTrackChanged` if the active track differs from the last one reported. */
  protected reportActiveTrack(reason: ActiveTrackChangedReason) {
    const index = this.currentIndex;
    const track = index === undefined ? undefined : this.playlist[index];
    const last = this.reportedTrack;
    if (last?.index === index && last?.track === track) {
      return;
    }
    this.reportedTrack =
      index === undefined || track === undefined ? undefined : { index, track };
    this.onActiveTrackChanged(last, reason);
  }

  /** Moves the active index when a queue edit shifts the active track. */
  private shiftCurrentIndex(index: number) {
    this.currentIndex = index;
    if (this.reportedTrack) {
      this.reportedTrack = { index, track: this.reportedTrack.track };
    }
  }

  protected async goToIndex(
    index: number,
    initialPosition?: number,
    reason: ActiveTrackChangedReason = 'seek'
  ) {
    const track = this.playlist[index];

    if (!track) {
      throw new Error('playlist_exhausted');
    }

    if (this.currentIndex !== index || this.current !== track) {
      this.currentIndex = index;
      this.reportActiveTrack(reason);
      await super.load(track);
    }

    if (initialPosition) {
      this.seekTo(initialPosition);
    }

    if (this.playWhenReady) {
      await this.play();
    }
  }

  public async add(tracks: Track[], insertBeforeIndex?: number) {
    if (insertBeforeIndex !== -1 && insertBeforeIndex !== undefined) {
      this.playlist.splice(insertBeforeIndex, 0, ...tracks);
      if (
        this.currentIndex !== undefined &&
        insertBeforeIndex <= this.currentIndex
      ) {
        this.shiftCurrentIndex(this.currentIndex + tracks.length);
      }
    } else {
      this.playlist.push(...tracks);
    }

    if (this.currentIndex === undefined) {
      await this.goToIndex(0, undefined, 'playlistChanged');
    }
  }

  public async skip(index: number, initialPosition?: number) {
    const track = this.playlist[index];

    if (track === undefined) {
      throw new Error('index out of bounds');
    }

    await this.goToIndex(index, initialPosition);
  }

  public async skipToNext(
    initialPosition?: number,
    reason: ActiveTrackChangedReason = 'seek'
  ) {
    if (this.currentIndex === undefined) return;

    const index = this.currentIndex + 1;
    await this.goToIndex(index, initialPosition, reason);
  }

  public async skipToPrevious(initialPosition?: number) {
    if (this.currentIndex === undefined) return;

    const index = this.currentIndex - 1;
    await this.goToIndex(index, initialPosition);
  }

  public getTrack(index: number): Track | null {
    const track = this.playlist[index];
    return track || null;
  }

  public setRepeatMode(mode: RepeatMode) {
    this.repeatMode = mode;
  }

  public getRepeatMode() {
    return this.repeatMode;
  }

  public async remove(indexes: number[]) {
    const removed = new Set(indexes);
    const current = this.currentIndex;
    this.playlist = this.playlist.filter((_track, idx) => !removed.has(idx));

    if (current === undefined) {
      return;
    }

    const index =
      current - [...removed].filter((idx) => idx >= 0 && idx < current).length;
    if (!removed.has(current)) {
      if (index !== current) {
        this.shiftCurrentIndex(index);
      }
      return;
    }

    if (this.playlist.length === 0) {
      this.currentIndex = undefined;
      this.reportActiveTrack('playlistChanged');
      if (this.current !== undefined) {
        await this.stop();
      }
    } else if (this.current === undefined) {
      this.currentIndex = index % this.playlist.length;
      this.reportActiveTrack('playlistChanged');
    } else {
      await this.goToIndex(
        index % this.playlist.length,
        undefined,
        'playlistChanged'
      );
    }
  }

  public async reset() {
    await this.stop();
    this.playlist = [];
    this.currentIndex = undefined;
    this.reportActiveTrack('playlistChanged');
  }

  public async removeUpcomingTracks() {
    if (this.currentIndex === undefined) return;
    this.playlist = this.playlist.slice(0, this.currentIndex + 1);
  }

  public async move(fromIndex: number, toIndex: number): Promise<void> {
    const track = this.playlist[fromIndex];
    if (!track) {
      throw new Error('index out of bounds');
    }

    this.playlist.splice(fromIndex, 1);
    this.playlist.splice(toIndex, 0, track);

    const current = this.currentIndex;
    if (current === undefined) {
      return;
    }
    const to = Math.min(toIndex, this.playlist.length - 1);
    if (fromIndex === current) {
      this.shiftCurrentIndex(to);
    } else if (fromIndex < current && to >= current) {
      this.shiftCurrentIndex(current - 1);
    } else if (fromIndex > current && to <= current) {
      this.shiftCurrentIndex(current + 1);
    }
  }

  // TODO
  public updateMetadataForTrack(_index: number, _metadata: Partial<Track>) {
    if (__DEV__) {
      console.warn('`updateMetadataForTrack` is currently unimplemented');
    }
  }

  public updateNowPlayingMetadata(_metadata: Partial<Track>) {
    if (__DEV__) {
      console.warn('`updateNowPlayingMetadata` is currently unimplemented');
    }
  }
}
