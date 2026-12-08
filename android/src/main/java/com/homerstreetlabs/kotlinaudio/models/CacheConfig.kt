// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.kotlinaudio.models

/**
 * Configuration for cache properties of player.
 */
data class CacheConfig(
    /**
     * Maximum player cache size in kilobytes.
     */
    val maxCacheSize: Long?,

    /**
     * Cache identifier, used to make cache directory.
     */
    val identifier: String = "TrackPlayer"
)

