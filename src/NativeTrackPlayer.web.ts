import type { TrackPlayerModule } from '../web/TrackPlayerModule';

// Under `.web` module suffixes, `import type { Spec }` from
// './NativeTrackPlayer' resolves to this file.
export type Spec = TrackPlayerModule;

const module = require('../web').default;
export const Constants = module?.getConstants();
export default module;
