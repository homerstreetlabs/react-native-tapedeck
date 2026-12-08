// Modified by Homer Street Labs Inc. from the react-native-track-player original. See NOTICE.
package com.homerstreetlabs.tapedeck.model

import androidx.annotation.OptIn
import androidx.media3.common.Metadata
import androidx.media3.common.util.UnstableApi
import androidx.media3.extractor.metadata.vorbis.VorbisComment
import androidx.media3.extractor.metadata.icy.IcyHeaders
import androidx.media3.extractor.metadata.icy.IcyInfo
import androidx.media3.extractor.metadata.id3.TextInformationFrame
import androidx.media3.extractor.metadata.id3.UrlLinkFrame
import androidx.media3.container.MdtaMetadataEntry
import com.homerstreetlabs.tapedeck.utils.Cp1252

@OptIn(UnstableApi::class)
data class PlaybackMetadata(
    val source: String,
    var title: String? = null,
    var url: String? = null,
    var artist: String? = null,
    var album: String? = null,
    var date: String? = null,
    var genre: String? = null
) {
    companion object {
        /**
         * ID3 Metadata (MP3)
         * https://en.wikipedia.org/wiki/ID3
         */
        fun fromId3Metadata(metadata: Metadata): PlaybackMetadata? {
            var handled = false

            var title: String? = null
            var url: String? = null
            var artist: String? = null
            var album: String? = null
            var date: String? = null
            var genre: String? = null

            (0 until metadata.length()).forEach { i ->
                when (val entry = metadata[i]) {
                    is TextInformationFrame -> {
                        when (entry.id.uppercase()) {
                            "TIT2", "TT2" -> {
                                handled = true
                                title = entry.values[0]
                            }
                            "TALB", "TOAL", "TAL" -> {
                                handled = true
                                album = entry.values[0]
                            }
                            "TOPE", "TPE1", "TP1" -> {
                                handled = true
                                artist = entry.values[0]
                            }
                            "TDRC", "TOR" -> {
                                handled = true
                                date = entry.values[0]
                            }
                            "TCON", "TCO" -> {
                                handled = true
                                genre = entry.values[0]
                            }

                        }
                    }
                    is UrlLinkFrame -> {
                        when (entry.id.uppercase()) {
                            "WOAS", "WOAF", "WOAR", "WAR" -> {
                                handled = true;
                                url = entry.url;
                            }
                        }
                    }
                }
            }


            return if (handled) PlaybackMetadata("id3", title, url, artist, album, date, genre) else null
        }

        /**
         * Shoutcast / Icecast metadata (ICY protocol)
         * https://cast.readme.io/docs/icy
         */
        fun fromIcy(metadata: Metadata): PlaybackMetadata? {
            for (i in 0 until metadata.length()) {
                when (val entry = metadata[i]) {
                    is IcyHeaders -> {
                        return PlaybackMetadata(
                            "icy-headers",
                            title = Cp1252.repair(entry.name),
                            url = Cp1252.repair(entry.url),
                            genre = Cp1252.repair(entry.genre)
                        )
                    }
                    is IcyInfo -> {
                        // Repair the whole StreamTitle once, before it is
                        // split, so artist and title are decoded alike.
                        val streamTitle = Cp1252.repair(entry.title)
                        val artist: String?
                        val title: String?
                        val index = streamTitle?.indexOf(" - ") ?: -1
                        if (streamTitle != null && index != -1) {
                            artist = streamTitle.substring(0, index)
                            title = streamTitle.substring(index + 3)
                        } else {
                            artist = null
                            title = streamTitle
                        }

                        return PlaybackMetadata(
                            "icy",
                            title = title,
                            url = Cp1252.repair(entry.url),
                            artist = artist
                        )
                    }
                }
            }

            return null
        }

        /**
         * Vorbis Comments (Vorbis, FLAC, Opus, Speex, Theora)
         * https://xiph.org/vorbis/doc/v-comment.html
         */
        fun fromVorbisComment(metadata: Metadata): PlaybackMetadata? {
            var handled = false;

            var title: String? = null
            var url: String? = null
            var artist: String? = null
            var album: String? = null
            var date: String? = null
            var genre: String? = null

            for (i in 0 until metadata.length()) {
                val entry = metadata[i]
                if (entry is VorbisComment) {
                    when (entry.key) {
                        "TITLE" -> {
                            handled = true
                            title = entry.value;
                        }
                        "ARTIST" -> {
                            handled = true
                            artist = entry.value;
                        }
                        "ALBUM" -> {
                            handled = true
                            album = entry.value;
                        }
                        "DATE" -> {
                            handled = true
                            date = entry.value
                        }
                        "GENRE" -> {
                            handled = true
                            genre = entry.value
                        }
                        "URL" -> {
                            handled = true
                            url = entry.value
                        }
                    }
                }
            }
            return if (handled) PlaybackMetadata("vorbis-comment", title, url, artist, album, date, genre) else null
        }

        /**
         * QuickTime MDTA metadata (mov, qt)
         * https://developer.apple.com/library/archive/documentation/QuickTime/QTFF/Metadata/Metadata.html
         */
        fun fromQuickTime(metadata: Metadata): PlaybackMetadata? {
            var handled = false;

            var title: String? = null
            var artist: String? = null
            var album: String? = null
            var date: String? = null
            var genre: String? = null

            for (i in 0 until metadata.length()) {
                val entry = metadata[i];
                if (entry is MdtaMetadataEntry) {
                    when (entry.key) {
                        "com.apple.quicktime.title" -> {
                            handled = true
                            title = entry.value.toString();
                        }
                        "com.apple.quicktime.artist" -> {
                            handled = true
                            artist = entry.value.toString();
                        }
                        "com.apple.quicktime.album" -> {
                            handled = true
                            album = entry.value.toString();
                        }
                        "com.apple.quicktime.creationdate" -> {
                            handled = true
                            date = entry.value.toString();
                        }
                        "com.apple.quicktime.genre" -> {
                            handled = true
                            genre = entry.value.toString();
                        }
                    }
                }
            }

            return if (handled) PlaybackMetadata("quicktime", title = title, artist = artist, album = album, date = date, genre = genre) else null
        }
    }
}
