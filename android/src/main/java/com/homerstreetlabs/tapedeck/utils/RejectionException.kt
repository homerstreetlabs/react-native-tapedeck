// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.utils

import com.facebook.react.bridge.Promise

/**
 * @author Jonathan Puckey @puckey
 */
data class RejectionException(
    override val message: String,
    val code : String
) : Exception(message)
