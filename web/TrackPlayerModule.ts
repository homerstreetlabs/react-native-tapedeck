// Modified 2026-05-08 for react-native-audio-player: stub Cast methods (C2),
// presentAirPlayPicker no-op (B2), and setCarPlayTabs no-op (D2a — CarPlay is
// iOS-only, no equivalent on web).
// Modified 2026-05-09 for react-native-audio-player: make `getPlayWhenReady` and
// `getActiveTrackIndex` synchronous to match the TurboModule spec change in A.1.a.
// Modified 2026-05-22 for react-native-audio-player: make `getProgress` and
// `getQueue` synchronous, and add a new synchronous `isPlaying` getter.
// Mirrors the matching native spec change.
import { DeviceEventEmitter } from 'react-native';

import type { Spec } from '../src/NativeTrackPlayer';
import type {
  ActiveTrackChangedReason,
  Track,
  UpdateOptions,
  PlaybackState,
  PlayerOptions,
} from '../src/interfaces';
import { Event } from '../src/constants/Event';
import { State } from '../src/constants/State';
import { PlaylistPlayer, RepeatMode, type ActiveTrack } from './TrackPlayer';
import { SetupNotCalledError } from './TrackPlayer/SetupNotCalledError';

export class TrackPlayerModule extends PlaylistPlayer implements Spec {
  protected emitter = DeviceEventEmitter;
  protected progressUpdateEventInterval: NodeJS.Timeout | undefined;
  /** @see PlayerOptions.liveResumeBehavior */
  protected resumeLiveAtEdge = false;
  /** A `seekTo()` made while stopped, applied when `play()` reloads that track. */
  private stoppedSeek?: { track: Track; position: number };

  public getConstants() {
    return {
      // Capabilities
      CAPABILITY_JUMP_BACKWARD: 0,
      CAPABILITY_JUMP_FORWARD: 1,
      CAPABILITY_PAUSE: 2,
      CAPABILITY_PLAY: 3,
      CAPABILITY_PLAY_FROM_ID: 4,
      CAPABILITY_PLAY_FROM_SEARCH: 5,
      CAPABILITY_SEEK_TO: 6,
      CAPABILITY_SET_RATING: 7,
      CAPABILITY_SKIP: 8,
      CAPABILITY_SKIP_TO_NEXT: 9,
      CAPABILITY_SKIP_TO_PREVIOUS: 10,
      CAPABILITY_STOP: 11,

      // Rating Types
      RATING_HEART: 0,
      RATING_THUMBS_UP_DOWN: 1,
      RATING_3_STARS: 2,
      RATING_4_STARS: 3,
      RATING_5_STARS: 4,
      RATING_PERCENTAGE: 5,

      // Pitch Algorithms
      PITCH_ALGORITHM_LINEAR: 0,
      PITCH_ALGORITHM_MUSIC: 1,
      PITCH_ALGORITHM_VOICE: 2,

      // States
      STATE_BUFFERING: 'STATE_BUFFERING',
      STATE_LOADING: 'STATE_LOADING',
      STATE_NONE: 'STATE_NONE',
      STATE_PAUSED: 'STATE_PAUSED',
      STATE_PLAYING: 'STATE_PLAYING',
      STATE_READY: 'STATE_READY',
      STATE_STOPPED: 'STATE_STOPPED',

      // Repeat Modes
      REPEAT_OFF: RepeatMode.Off,
      REPEAT_TRACK: RepeatMode.Track,
      REPEAT_QUEUE: RepeatMode.Playlist,
    };
  }

  // observe and emit state changes
  public get state(): PlaybackState {
    return super.state;
  }
  public set state(newState: PlaybackState) {
    super.state = newState;
    this.emitter.emit(Event.PlaybackState, newState);
  }

  public async updateOptions(options: UpdateOptions) {
    this.setupProgressUpdates(options.progressUpdateEventInterval);
  }

  public async setupPlayer(options?: PlayerOptions) {
    if (!this.setupPromise) {
      this.resumeLiveAtEdge = options?.liveResumeBehavior === 'live-edge';
    }
    return super.setupPlayer();
  }

  /**
   * `liveResumeBehavior: 'live-edge'` — catch a live stream up to what's
   * on air before resuming, rather than replaying audio buffered while
   * paused. Browser and OS media controls reach here through the Media
   * Session play handler that `Player` registers.
   */
  public async play() {
    if (!this.element) throw new SetupNotCalledError();
    if (this.current === undefined) {
      if (this.currentIndex === undefined) return;
      const track = this.playlist[this.currentIndex];
      const seek = this.stoppedSeek;
      this.stoppedSeek = undefined;
      this.playWhenReady = true;
      return this.goToIndex(
        this.currentIndex,
        seek && seek.track === track ? seek.position : undefined
      );
    }
    if (this.resumeLiveAtEdge) {
      this.seekToLiveEdge();
    }
    return super.play();
  }

  public async stop() {
    await super.stop();
    this.stoppedSeek = undefined;
    this.playWhenReady = false;
    this.state = { state: State.Stopped };
  }

  protected setupProgressUpdates(interval?: number) {
    // clear and reset interval
    this.clearUpdateEventInterval();
    if (interval) {
      this.clearUpdateEventInterval();
      this.progressUpdateEventInterval = setInterval(() => {
        if (this.state.state === State.Playing) {
          const progress = this.getProgress();
          this.emitter.emit(Event.PlaybackProgressUpdated, {
            ...progress,
            track: this.currentIndex,
          });
        }
      }, interval * 1000);
    }
  }

  protected clearUpdateEventInterval() {
    if (this.progressUpdateEventInterval) {
      clearInterval(this.progressUpdateEventInterval);
    }
  }

  protected async onPlaylistEnded() {
    await super.onPlaylistEnded();
    this.emitter.emit(Event.PlaybackQueueEnded, {
      track: this.currentIndex,
      position: this.element!.currentTime,
    });
  }

  public get playWhenReady(): boolean {
    return super.playWhenReady;
  }

  public set playWhenReady(pwr: boolean) {
    const didChange = pwr !== this._playWhenReady;
    super.playWhenReady = pwr;

    if (didChange) {
      this.emitter.emit(Event.PlaybackPlayWhenReadyChanged, {
        playWhenReady: this._playWhenReady,
      });
    }
  }

  public getPlayWhenReady(): boolean {
    return this.playWhenReady;
  }

  /**
   * The pause belongs here rather than in the `playWhenReady` setter, because
   * `play()`, `pause()` and `stop()` all assign that flag themselves and must
   * not pick up a pause as a side effect.
   */
  public async setPlayWhenReady(pwr: boolean): Promise<boolean> {
    if (pwr) {
      await this.play();
    } else {
      await this.pause();
    }
    return this.playWhenReady;
  }

  public async load(track: Track) {
    if (!this.element) throw new SetupNotCalledError();
    if (this.currentIndex === undefined) {
      this.playlist.push(track);
      this.currentIndex = this.playlist.length - 1;
    } else {
      this.playlist[this.currentIndex] = track;
    }
    this.reportActiveTrack('playlistChanged');
    await super.load(track);
  }

  protected onActiveTrackChanged(
    last: ActiveTrack | undefined,
    reason: ActiveTrackChangedReason
  ) {
    this.emitter.emit(Event.PlaybackActiveTrackChanged, {
      lastTrack: last?.track,
      lastPosition: this.element?.currentTime ?? 0,
      lastIndex: last?.index,
      index: this.currentIndex,
      track:
        this.currentIndex === undefined
          ? undefined
          : this.playlist[this.currentIndex],
      reason,
    });
  }

  public getQueue(): Track[] {
    return this.playlist;
  }

  public isPlaying(): boolean {
    return this.state.state === State.Playing;
  }

  // ----- Progress Sync (PR 4) -----------------------------------------
  // On web the durable layer is `localStorage`. Cheaper than IndexedDB,
  // synchronous (matches the iOS/Android UserDefaults/SharedPreferences
  // shape), and survives reloads.
  private get progressSyncStore() {
    if (typeof window !== 'undefined' && window.localStorage) {
      const KEY = 'react_native_audio_player.progressSync';
      return {
        read(): Record<string, unknown> {
          try {
            return JSON.parse(
              window.localStorage.getItem(KEY) ?? '{}'
            ) as Record<string, unknown>;
          } catch {
            return {} as Record<string, unknown>;
          }
        },
        write(next: Record<string, unknown>) {
          window.localStorage.setItem(KEY, JSON.stringify(next));
        },
      };
    }
    // SSR / no-DOM tests: in-memory fallback.
    return {
      read: (): Record<string, unknown> => ({}),
      write: (_: Record<string, unknown>) => {},
    };
  }

  public async progressSyncPersist(
    trackId: string,
    positionSec: number,
    durationSec: number
  ): Promise<void> {
    const all = this.progressSyncStore.read();
    all[trackId] = { positionSec, durationSec, updatedAt: Date.now() };
    this.progressSyncStore.write(all);
  }

  public async progressSyncGetPersisted(
    trackId: string
  ): Promise<object | null> {
    const all = this.progressSyncStore.read();
    const entry = all[trackId];
    return entry && typeof entry === 'object' ? (entry as object) : null;
  }

  public async progressSyncClearPersisted(
    trackId: string | null
  ): Promise<void> {
    if (trackId === null) {
      this.progressSyncStore.write({});
      return;
    }
    const all = this.progressSyncStore.read();
    delete all[trackId];
    this.progressSyncStore.write(all);
  }

  public async setQueue(queue: Track[]) {
    await super.stop();
    this.playlist = queue;
    this.currentIndex = queue.length > 0 ? 0 : undefined;
    this.reportActiveTrack('playlistChanged');
  }

  public async getActiveTrack(): Promise<Track | undefined> {
    return this.currentIndex === undefined
      ? undefined
      : this.playlist[this.currentIndex];
  }

  public getActiveTrackIndex(): number | null {
    // per the existing spec, this should throw if setup hasn't been called
    if (!this.element || !this.player) throw new SetupNotCalledError();
    return this.currentIndex ?? null;
  }

  public async getPlaybackState(): Promise<PlaybackState> {
    return this.state;
  }

  /**
   * overrides to match interface definition
   *
   * NOTE: these can be removed once we migrate to a sync API
   */
  public async pause() {
    return super.pause();
  }
  public async seekBy(seconds: number) {
    return super.seekBy(seconds);
  }
  public async seekTo(seconds: number) {
    if (this.current === undefined && this.currentIndex !== undefined) {
      this.stoppedSeek = {
        track: this.playlist[this.currentIndex]!,
        position: seconds,
      };
      return;
    }
    return super.seekTo(seconds);
  }
  public async seekToLiveEdge() {
    return super.seekToLiveEdge();
  }
  public async setVolume(volume: number) {
    return super.setVolume(volume);
  }
  // @ts-expect-error - promise return
  public async getVolume() {
    return super.getVolume();
  }
  // @ts-expect-error - promise return
  public async setRate(rate: number) {
    return super.setRate(rate);
  }

  /**
   * stubbed methods for cross-platform compat
   */
  public addListener() {}
  public removeListeners() {}
  public setHandledRemoteEvents(_eventNames: string[]) {}
  public setListenerPending(_pending: boolean) {}
  public async acquireWakeLock() {}
  public async abandonWakeLock() {}
  public async validateOnStartCommandIntent() {
    return true;
  }

  // Sleep timer is a no-op on web; the consumer's app may run in a tab
  // that gets throttled, and the underlying HTMLAudioElement is paused
  // when the tab backgrounds, so a true timer would behave erratically.
  public async setSleepTimer() {}
  public async getSleepTimer() {
    return { active: false };
  }

  // Web has no concept of native preloading — the underlying shaka-player
  // already prefetches its current item. These are intentional no-ops.
  public async preloadNext(_count: number) {}
  public async cancelPreload() {}

  public async presentAirPlayPicker(): Promise<void> {
    throw new Error('AirPlay is not supported on web');
  }

  // Cast (feature C2) — web has no Cast support; report SDK absent.
  public async castGetState(): Promise<string> {
    return 'no-devices';
  }
  public async castGetDevices(): Promise<object[]> {
    return [];
  }
  public async castConnect(_deviceId: string): Promise<void> {
    throw new Error('Cast is not supported on web');
  }
  public async castDisconnect(): Promise<void> {
    /* no-op */
  }

  // Browse-tree IPC — web has no in-car surface, so these are no-ops kept
  // for cross-platform API parity.
  public setBrowseRootChildrenStyle(_style: unknown) {}
  public async setBrowseTree(_rootId: string) {}
  public async clearBrowseTree() {}
  public provideBrowseChildren(_requestId: number, _children: unknown[]) {}
  public async getBrowseTreeInfo() {
    return { hasPersistedTree: false };
  }

  // CarPlay tabs (D2a) — CarPlay is iOS-only; on web this is a stored
  // no-op so cross-platform call sites don't need to platform-branch.
  public async setCarPlayTabs(_tabs: object[]) {}
}
