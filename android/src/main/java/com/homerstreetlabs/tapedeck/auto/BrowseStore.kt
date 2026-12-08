package com.homerstreetlabs.tapedeck.auto

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
import android.os.Bundle
import android.support.v4.media.MediaBrowserCompat
import android.support.v4.media.MediaDescriptionCompat
import org.json.JSONArray
import org.json.JSONObject
import timber.log.Timber
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Persistence for the Android Auto browse configuration.
 *
 * Android Auto can bind [RNTapedeckBrowserService] after the app process
 * was killed, long before (or without) the JS runtime starting. The
 * in-memory root id is null at that point, so without persistence the app
 * shows up as not browsable. This store keeps:
 *
 *  - the root id registered by `setBrowseTree`, how many times it was
 *    published, and the layout of the root's children, in
 *    SharedPreferences;
 *  - a bounded snapshot of the last children JS returned per parent id, as
 *    a JSON file in the app's cache directory.
 *
 * The snapshot is served when JS is not running yet or does not answer in
 * time. Only wire fields are stored (id, title, subtitle, iconUrl as a
 * string, playable/browsable flags, childrenStyle and the JSON `extras`)
 * so everything is JSON-safe. Search results (`"search:"` parent ids) are
 * never persisted.
 *
 * All snapshot state is guarded by [lock]; file writes happen on a single
 * background thread, writing a temp file and renaming it over the old one.
 */
internal object BrowseStore {
    private const val PREFS_NAME = "com.homerstreetlabs.tapedeck.browse"
    private const val KEY_ROOT_ID = "rootId"
    private const val KEY_PUBLISH_COUNT = "publishCount"
    private const val KEY_ROOT_CHILDREN_STYLE = "rootChildrenStyle"
    private const val SNAPSHOT_FILE = "rnap_browse_snapshot.json"
    private const val SNAPSHOT_VERSION = 1

    /** Maximum number of parent ids kept in the snapshot (least recently
     *  stored are dropped first). */
    internal const val MAX_SNAPSHOT_PARENTS = 64

    /** Maximum number of children kept per parent id. */
    internal const val MAX_SNAPSHOT_ITEMS_PER_PARENT = 200

    /** Upper bound for the serialized snapshot, in characters. */
    internal const val MAX_SNAPSHOT_CHARS = 512 * 1024

    /** Most items whose extras are remembered for a tap. */
    private const val MAX_SENT_EXTRAS = 2000

    private val lock = Any()

    /** parentId -> children (wire JSON). Insertion order = age; the eldest
     *  entry is dropped when the snapshot grows past its bounds. */
    private val snapshot = LinkedHashMap<String, JSONArray>()
    private var snapshotLoaded = false

    private val writer: ExecutorService = Executors.newSingleThreadExecutor { r ->
        Thread(r, "rnap-browse-store").apply { isDaemon = true }
    }

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun snapshotFile(context: Context): File =
        File(context.applicationContext.cacheDir, SNAPSHOT_FILE)

    // ------------------------------------------------------------------
    // Root id
    // ------------------------------------------------------------------

    fun persistedRootId(context: Context): String? =
        try {
            prefs(context).getString(KEY_ROOT_ID, null)
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: failed to read persisted root id")
            null
        }

    /**
     * Persist [rootId]. A different root id than the persisted one drops the
     * children snapshot (its parent ids belong to the old tree). Null clears
     * the root id and deletes the snapshot.
     */
    fun persistRootId(context: Context, rootId: String?) {
        val previous = persistedRootId(context)
        try {
            val prefs = prefs(context)
            val editor = prefs.edit()
            if (rootId == null) {
                editor.remove(KEY_ROOT_ID)
                editor.remove(KEY_PUBLISH_COUNT)
                editor.remove(KEY_ROOT_CHILDREN_STYLE)
                cachedRootChildrenStyle = emptyMap()
            } else {
                val count = if (rootId == previous) prefs.getInt(KEY_PUBLISH_COUNT, 0) + 1 else 1
                editor.putString(KEY_ROOT_ID, rootId)
                editor.putInt(KEY_PUBLISH_COUNT, count)
            }
            editor.apply()
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: failed to persist root id")
        }
        if (rootId == null || rootId != previous) {
            clearSnapshot(context)
        }
    }

    /** How many times the persisted root id was published, or null. */
    fun publishCount(context: Context): Int? =
        try {
            prefs(context).getInt(KEY_PUBLISH_COUNT, 0).takeIf { it > 0 }
        } catch (t: Throwable) {
            null
        }

    // ------------------------------------------------------------------
    // Layout of the root's children
    // ------------------------------------------------------------------

    @Volatile
    private var cachedRootChildrenStyle: Map<String, String>? = null

    /** Persist the `childrenStyle` option of `setBrowseTree`. */
    fun persistRootChildrenStyle(context: Context, style: Map<String, String>) {
        cachedRootChildrenStyle = style
        try {
            prefs(context).edit()
                .putString(KEY_ROOT_CHILDREN_STYLE, JSONObject(style).toString())
                .apply()
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: failed to persist the root children style")
        }
    }

    fun rootChildrenStyle(context: Context): Map<String, String> {
        cachedRootChildrenStyle?.let { return it }
        val style = try {
            val json = JSONObject(prefs(context).getString(KEY_ROOT_CHILDREN_STYLE, null) ?: "{}")
            json.keys().asSequence().associateWith { json.optString(it) }
        } catch (t: Throwable) {
            emptyMap()
        }
        cachedRootChildrenStyle = style
        return style
    }

    // ------------------------------------------------------------------
    // Children snapshot
    // ------------------------------------------------------------------

    /** Children last stored for [parentId], or null when there are none. */
    fun snapshotFor(context: Context, parentId: String): List<MediaBrowserCompat.MediaItem>? {
        val array = synchronized(lock) {
            loadIfNeededLocked(context)
            snapshot[parentId]
        } ?: return null
        return jsonToMediaItems(array)
    }

    /** Record [items] as the latest answer for [parentId]. */
    fun storeSnapshot(
        context: Context,
        parentId: String,
        items: List<MediaBrowserCompat.MediaItem>,
    ) {
        if (parentId.startsWith(RNTapedeckBrowserService.SEARCH_PARENT_ID_PREFIX)) return
        val array = mediaItemsToJson(items.take(MAX_SNAPSHOT_ITEMS_PER_PARENT))
        val serialized: String = synchronized(lock) {
            loadIfNeededLocked(context)
            snapshot.remove(parentId)
            snapshot[parentId] = array
            while (snapshot.size > MAX_SNAPSHOT_PARENTS) {
                val eldest = snapshot.keys.iterator().next()
                snapshot.remove(eldest)
            }
            var json = serializeLocked()
            while (json.length > MAX_SNAPSHOT_CHARS && snapshot.size > 1) {
                val eldest = snapshot.keys.iterator().next()
                snapshot.remove(eldest)
                json = serializeLocked()
            }
            if (json.length > MAX_SNAPSHOT_CHARS) {
                // A single oversized list: keep nothing rather than a file
                // that grows without bound.
                snapshot.clear()
                json = serializeLocked()
            }
            json
        }
        val file = snapshotFile(context)
        writer.execute { writeFile(file, serialized) }
    }

    // ------------------------------------------------------------------
    // Extras of tapped items
    // ------------------------------------------------------------------

    /** mediaId -> extras JSON of items sent to a car in this process,
     *  search results included, least recently sent dropped first. */
    private val sentExtras = object : LinkedHashMap<String, String>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, String>?) =
            size > MAX_SENT_EXTRAS
    }

    /** Remember the extras of [items] for [extrasFor]. */
    fun rememberExtras(items: List<MediaBrowserCompat.MediaItem>) {
        synchronized(lock) {
            for (item in items) {
                val id = item.description.mediaId ?: continue
                val json = item.description.extras?.getString(BrowseExtras.JSON_KEY)
                if (json != null) sentExtras[id] = json else sentExtras.remove(id)
            }
        }
    }

    /**
     * The `extras` of the browse item [mediaId], for `remote-play-id`:
     * from the play request when the controller passed the item's extras
     * back, else from the items sent in this process, else from the
     * snapshot (a tap after a process kill). Null when it had none.
     */
    fun extrasFor(context: Context, mediaId: String, requestExtras: Bundle?): Bundle? {
        val json = requestExtras?.getString(BrowseExtras.JSON_KEY)
            ?: synchronized(lock) {
                sentExtras[mediaId] ?: run {
                    loadIfNeededLocked(context)
                    snapshotExtrasLocked(mediaId)
                }
            }
            ?: return null
        return try {
            BrowseExtras.toBundle(JSONObject(json))
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: unreadable extras for %s", mediaId)
            null
        }
    }

    private fun snapshotExtrasLocked(mediaId: String): String? {
        for (children in snapshot.values.reversed()) {
            for (i in 0 until children.length()) {
                val node = children.optJSONObject(i) ?: continue
                if (node.optString("id") == mediaId) {
                    node.optJSONObject("extras")?.let { return it.toString() }
                }
            }
        }
        return null
    }

    fun clearSnapshot(context: Context) {
        synchronized(lock) {
            snapshot.clear()
            // Nothing left to load: a cleared snapshot must not be
            // repopulated from a stale file that the writer deletes later.
            snapshotLoaded = true
        }
        val file = snapshotFile(context)
        writer.execute {
            try {
                if (file.exists()) file.delete()
            } catch (t: Throwable) {
                Timber.w(t, "BrowseStore: failed to delete snapshot")
            }
        }
    }

    private fun loadIfNeededLocked(context: Context) {
        if (snapshotLoaded) return
        snapshotLoaded = true
        val file = snapshotFile(context)
        try {
            if (!file.exists()) return
            val text = file.readText()
            if (text.length > MAX_SNAPSHOT_CHARS) return
            val root = JSONObject(text)
            if (root.optInt("version", 0) != SNAPSHOT_VERSION) return
            val entries = root.optJSONArray("entries") ?: return
            for (i in 0 until entries.length()) {
                val entry = entries.optJSONObject(i) ?: continue
                val parentId = entry.optString("parentId", "")
                val children = entry.optJSONArray("children") ?: continue
                if (parentId.isEmpty()) continue
                snapshot[parentId] = children
            }
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: ignoring unreadable snapshot")
            snapshot.clear()
        }
    }

    private fun serializeLocked(): String {
        val entries = JSONArray()
        for ((parentId, children) in snapshot) {
            entries.put(JSONObject().put("parentId", parentId).put("children", children))
        }
        return JSONObject()
            .put("version", SNAPSHOT_VERSION)
            .put("entries", entries)
            .toString()
    }

    private fun writeFile(file: File, contents: String) {
        try {
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(contents)
            if (!tmp.renameTo(file)) {
                file.writeText(contents)
                tmp.delete()
            }
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: failed to write snapshot")
        }
    }

    // ------------------------------------------------------------------
    // MediaItem <-> JSON
    // ------------------------------------------------------------------

    private fun mediaItemsToJson(items: List<MediaBrowserCompat.MediaItem>): JSONArray {
        val array = JSONArray()
        for (item in items) {
            val description = item.description
            val id = description.mediaId ?: continue
            val node = JSONObject()
            node.put("id", id)
            node.put("title", description.title?.toString() ?: id)
            description.subtitle?.toString()?.let { node.put("subtitle", it) }
            description.iconUri?.toString()?.let { node.put("iconUrl", it) }
            node.put("playable", item.isPlayable)
            node.put("browsable", item.isBrowsable)
            val extras = description.extras
            extras?.getString(BrowseExtras.JSON_KEY)?.let {
                try {
                    node.put("extras", JSONObject(it))
                } catch (t: Throwable) {
                    Timber.w(t, "BrowseStore: dropping unreadable extras of %s", id)
                }
            }
            val style = BrowseExtras.childrenStyleOf(extras)
            if (style.isNotEmpty()) node.put("childrenStyle", JSONObject(style))
            array.put(node)
        }
        return array
    }

    private fun jsonToMediaItems(array: JSONArray): List<MediaBrowserCompat.MediaItem> {
        val items = ArrayList<MediaBrowserCompat.MediaItem>(array.length())
        for (i in 0 until array.length()) {
            val node = array.optJSONObject(i) ?: continue
            val id = node.optString("id", "")
            if (id.isEmpty()) continue
            val title = node.optString("title", id)
            val subtitle = if (node.has("subtitle")) node.optString("subtitle") else null
            val iconUrl = if (node.has("iconUrl")) node.optString("iconUrl") else null
            val builder = MediaDescriptionCompat.Builder()
                .setMediaId(id)
                .setTitle(title)
            if (subtitle != null) builder.setSubtitle(subtitle)
            if (!iconUrl.isNullOrEmpty()) builder.setIconUri(Uri.parse(iconUrl))
            val extras = Bundle()
            node.optJSONObject("extras")?.let { extras.putString(BrowseExtras.JSON_KEY, it.toString()) }
            node.optJSONObject("childrenStyle")?.let { style ->
                val layouts = style.keys().asSequence().associateWith { style.optString(it) }
                BrowseExtras.putChildrenStyle(extras, layouts, emptyMap())
            }
            if (!extras.isEmpty) builder.setExtras(extras)
            var flags = 0
            if (node.optBoolean("playable", false)) {
                flags = flags or MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
            }
            if (node.optBoolean("browsable", false)) {
                flags = flags or MediaBrowserCompat.MediaItem.FLAG_BROWSABLE
            }
            if (flags == 0) flags = MediaBrowserCompat.MediaItem.FLAG_PLAYABLE
            items.add(MediaBrowserCompat.MediaItem(builder.build(), flags))
        }
        return items
    }
}
