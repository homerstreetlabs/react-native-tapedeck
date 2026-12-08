// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.model

enum class State(val state: String) {
    Buffering("buffering"),
    None("none"),
    Ready("ready"),
    Paused("paused"),
    Stopped("stopped"),
    Playing("playing"),
    Loading("loading"),
    Error("error"),
    Ended("ended"),
}