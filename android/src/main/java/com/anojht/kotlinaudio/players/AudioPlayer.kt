package com.anojht.kotlinaudio.players

import android.content.Context
import com.anojht.kotlinaudio.models.BufferConfig
import com.anojht.kotlinaudio.models.CacheConfig
import com.anojht.kotlinaudio.models.PlayerConfig
import com.anojht.kotlinaudio.models.PlayerOptions

open class AudioPlayer(context: Context, playerConfig: PlayerOptions = PlayerOptions()): BaseAudioPlayer(context, playerConfig)