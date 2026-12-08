// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.extensions

inline fun <reified T : Enum<T>, V> ((T) -> V).find(value: V): T? {
    return enumValues<T>().firstOrNull { this(it) == value }
}