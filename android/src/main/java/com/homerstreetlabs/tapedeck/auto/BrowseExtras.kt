package com.homerstreetlabs.tapedeck.auto

import android.os.Bundle
import androidx.media.utils.MediaConstants
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a browse item carries in its description extras: the app's
 * `extras` object, as JSON so it survives parceling to the car and the
 * snapshot unchanged, and the content style hints for a folder's children.
 */
internal object BrowseExtras {
    /** Description extras key of the JSON form of `BrowseNode.extras`. */
    const val JSON_KEY = "com.homerstreetlabs.tapedeck.BROWSE_EXTRAS"

    private val STYLE_KEYS = mapOf(
        "browsable" to MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_BROWSABLE,
        "playable" to MediaConstants.DESCRIPTION_EXTRAS_KEY_CONTENT_STYLE_PLAYABLE,
    )

    private val STYLE_VALUES = mapOf(
        "list" to MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_LIST_ITEM,
        "grid" to MediaConstants.DESCRIPTION_EXTRAS_VALUE_CONTENT_STYLE_GRID_ITEM,
    )

    /** The wire style (`{ browsable?, playable? }` of `'list' | 'grid'`) as
     *  a map, keeping only known kinds and layouts. */
    fun childrenStyle(style: Bundle?): Map<String, String> {
        if (style == null) return emptyMap()
        return STYLE_KEYS.keys
            .mapNotNull { kind -> style.getString(kind)?.takeIf { it in STYLE_VALUES }?.let { kind to it } }
            .toMap()
    }

    /**
     * Content style hints for the children of a folder. A car applies the
     * root's hints to every folder that has none, but the root style is
     * only meant for the root's children: a kind the root styles and
     * [style] leaves out gets the car's default, a list, explicitly.
     */
    fun putChildrenStyle(extras: Bundle, style: Map<String, String>, rootStyle: Map<String, String>) {
        for ((kind, key) in STYLE_KEYS) {
            val layout = style[kind] ?: if (kind in rootStyle) "list" else null
            STYLE_VALUES[layout]?.let { extras.putInt(key, it) }
        }
    }

    /** The root style as the extras of the browser root, or null. */
    fun rootExtras(rootStyle: Map<String, String>): Bundle? {
        if (rootStyle.isEmpty()) return null
        return Bundle().apply {
            for ((kind, layout) in rootStyle) {
                val key = STYLE_KEYS[kind] ?: continue
                STYLE_VALUES[layout]?.let { putInt(key, it) }
            }
        }
    }

    /** The style hints in description [extras], back in wire form. */
    fun childrenStyleOf(extras: Bundle?): Map<String, String> {
        if (extras == null) return emptyMap()
        val layouts = STYLE_VALUES.entries.associate { (layout, value) -> value to layout }
        return STYLE_KEYS
            .mapNotNull { (kind, key) -> layouts[extras.getInt(key, 0)]?.let { kind to it } }
            .toMap()
    }

    /** A bridge map (from `Arguments.toBundle`) as a JSON object. */
    fun toJson(bundle: Bundle): JSONObject {
        val json = JSONObject()
        for (key in bundle.keySet()) {
            @Suppress("DEPRECATION")
            json.put(key, toJsonValue(bundle.get(key)))
        }
        return json
    }

    private fun toJsonValue(value: Any?): Any = when (value) {
        null -> JSONObject.NULL
        is Bundle -> toJson(value)
        is List<*> -> JSONArray().apply { value.forEach { put(toJsonValue(it)) } }
        is Array<*> -> JSONArray().apply { value.forEach { put(toJsonValue(it)) } }
        is String, is Boolean, is Number -> value
        else -> value.toString()
    }

    /**
     * A JSON object as a Bundle for `Arguments.fromBundle`. Strings stay
     * strings, so `"007"` does not turn into `7`. Arrays become lists,
     * which only work in this process; the Bundle is never parceled.
     */
    fun toBundle(json: JSONObject): Bundle {
        val bundle = Bundle()
        for (key in json.keys()) {
            when (val value = json.opt(key)) {
                null, JSONObject.NULL -> bundle.putString(key, null)
                is String -> bundle.putString(key, value)
                is Boolean -> bundle.putBoolean(key, value)
                is Int -> bundle.putInt(key, value)
                is Number -> bundle.putDouble(key, value.toDouble())
                is JSONObject -> bundle.putBundle(key, toBundle(value))
                is JSONArray -> bundle.putSerializable(key, toList(value))
                else -> bundle.putString(key, value.toString())
            }
        }
        return bundle
    }

    private fun toList(array: JSONArray): ArrayList<Any?> {
        val list = ArrayList<Any?>(array.length())
        for (i in 0 until array.length()) {
            list.add(
                when (val value = array.opt(i)) {
                    null, JSONObject.NULL -> null
                    is JSONObject -> toBundle(value)
                    is JSONArray -> toList(value)
                    is Int, is String, is Boolean -> value
                    is Number -> value.toDouble()
                    else -> value.toString()
                }
            )
        }
        return list
    }
}
