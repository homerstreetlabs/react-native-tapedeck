package com.homerstreetlabs.kotlinaudio.players

import android.content.Context
import com.homerstreetlabs.kotlinaudio.models.BufferConfig
import com.homerstreetlabs.kotlinaudio.models.CacheConfig
import com.homerstreetlabs.kotlinaudio.models.PlayerConfig
import com.homerstreetlabs.kotlinaudio.models.PlayerOptions

open class AudioPlayer(context: Context, playerConfig: PlayerOptions = PlayerOptions()): BaseAudioPlayer(context, playerConfig)