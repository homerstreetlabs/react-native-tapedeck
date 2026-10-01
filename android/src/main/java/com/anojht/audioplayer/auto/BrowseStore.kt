package com.anojht.audioplayer.auto

import android.content.Context
import android.content.SharedPreferences
import android.net.Uri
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
 * Android Auto can bind [RNAudioPlayerBrowserService] after the app process
 * was killed, long before (or without) the JS runtime starting. The
 * in-memory root id is null at that point, so without persistence the app
 * shows up as not browsable. This store keeps:
 *
 *  - the root id registered by `setBrowseTree`, in SharedPreferences;
 *  - a bounded snapshot of the last children JS returned per parent id, as
 *    a JSON file in the app's cache directory.
 *
 * The snapshot is served when JS is not running yet or does not answer in
 * time. Only plain wire fields are stored (id, title, subtitle, iconUrl as a
 * string, playable/browsable flags) so everything is JSON-safe. Search
 * results (`"search:"` parent ids) are never persisted.
 *
 * All snapshot state is guarded by [lock]; file writes happen on a single
 * background thread, writing a temp file and renaming it over the old one.
 */
internal object BrowseStore {
    private const val PREFS_NAME = "com.anojht.audioplayer.browse"
    private const val KEY_ROOT_ID = "rootId"
    private const val SNAPSHOT_FILE = "rnap_browse_snapshot.json"
    private const val SNAPSHOT_VERSION = 1

    /** Maximum number of parent ids kept in the snapshot (least recently
     *  stored are dropped first). */
    internal const val MAX_SNAPSHOT_PARENTS = 64

    /** Maximum number of children kept per parent id. */
    internal const val MAX_SNAPSHOT_ITEMS_PER_PARENT = 200

    /** Upper bound for the serialized snapshot, in characters. */
    internal const val MAX_SNAPSHOT_CHARS = 512 * 1024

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
            val editor = prefs(context).edit()
            if (rootId == null) editor.remove(KEY_ROOT_ID) else editor.putString(KEY_ROOT_ID, rootId)
            editor.apply()
        } catch (t: Throwable) {
            Timber.w(t, "BrowseStore: failed to persist root id")
        }
        if (rootId == null || rootId != previous) {
            clearSnapshot(context)
        }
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
        if (parentId.startsWith(RNAudioPlayerBrowserService.SEARCH_PARENT_ID_PREFIX)) return
        val array = mediaItemsToJson(items.take(MAX_SNAPSHOT_ITEMS_PER_PARENT))
        val serialized: String
        synchronized(lock) {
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
            serialized = json
        }
        val file = snapshotFile(context)
        writer.execute { writeFile(file, serialized) }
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
