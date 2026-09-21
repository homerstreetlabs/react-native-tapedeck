import { Player } from './Player';

import { State } from '../../src/constants/State';
import type { Track } from '../../src/interfaces';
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
          await this.goToIndex(this.currentIndex);
        }
        break;
      case RepeatMode.Playlist:
        if (this.currentIndex === this.playlist.length - 1) {
          await this.goToIndex(0);
        } else {
          await this.skipToNext();
        }
        break;
      default:
        try {
          await this.skipToNext();
        } catch (err) {
          if ((err as Error).message !== 'playlist_exhausted') {
            throw err;
          }
          this.onPlaylistEnded();
        }
        break;
    }
  }

  protected onPlaylistEnded() {
    console.warn('`onPlaylistEnded` is currently unimplemented');
  }

  /** Called when the active track changes, with the previous active track. */
  protected onActiveTrackChanged(_last?: ActiveTrack) {}

  /** Calls `onActiveTrackChanged` if the active track differs from the last one reported. */
  protected reportActiveTrack() {
    const index = this.currentIndex;
    const track = index === undefined ? undefined : this.playlist[index];
    const last = this.reportedTrack;
    if (last?.index === index && last?.track === track) {
      return;
    }
    this.reportedTrack =
      index === undefined || track === undefined ? undefined : { index, track };
    this.onActiveTrackChanged(last);
  }

  /** Moves the active index when a queue edit shifts the active track. */
  private shiftCurrentIndex(index: number) {
    this.currentIndex = index;
    if (this.reportedTrack) {
      this.reportedTrack = { index, track: this.reportedTrack.track };
    }
  }

  protected async goToIndex(index: number, initialPosition?: number) {
    const track = this.playlist[index];

    if (!track) {
      throw new Error('playlist_exhausted');
    }

    if (this.currentIndex !== index || this.current !== track) {
      this.currentIndex = index;
      this.reportActiveTrack();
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
      await this.goToIndex(0);
    }
  }

  public async skip(index: number, initialPosition?: number) {
    const track = this.playlist[index];

    if (track === undefined) {
      throw new Error('index out of bounds');
    }

    await this.goToIndex(index, initialPosition);
  }

  public async skipToNext(initialPosition?: number) {
    if (this.currentIndex === undefined) return;

    const index = this.currentIndex + 1;
    await this.goToIndex(index, initialPosition);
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
      this.reportActiveTrack();
      if (this.current !== undefined) {
        await this.stop();
      }
    } else if (this.current === undefined) {
      this.currentIndex = index % this.playlist.length;
      this.reportActiveTrack();
    } else {
      await this.goToIndex(index % this.playlist.length);
    }
  }

  public async reset() {
    await this.stop();
    this.playlist = [];
    this.currentIndex = undefined;
    this.reportActiveTrack();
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
    console.warn('`updateMetadataForTrack` is currently unimplemented');
  }

  public updateNowPlayingMetadata(_metadata: Partial<Track>) {
    console.warn('`updateNowPlayingMetadata` is currently unimplemented');
  }
}
