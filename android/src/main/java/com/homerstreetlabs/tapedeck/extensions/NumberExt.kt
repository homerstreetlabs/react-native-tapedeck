// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.extensions

class NumberExt {
    companion object {
        fun Number.toSeconds(): Double {
            return this.toDouble() / 1000
        }

        fun Number.toMilliseconds(): Long {
            return (this.toDouble() * 1000).toLong()
        }
    }
}