// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
// The bundler ships imported assets as already-resolved strings on
// web (either an absolute URL or a base64 data URI), so this function
// passes the value through unchanged. The native counterpart in
// `resolveAssetSource.ts` calls into `Image.resolveAssetSource` to
// turn a require() handle into a URL — that step isn't needed here.
const resolveAssetResource = (asset: unknown) => asset;

export default resolveAssetResource;
