package com.doublesymmetry.trackplayer.cast

import android.content.Context

/**
 * Implementation of the Google Cast SDK's `OptionsProvider` interface.
 *
 * **Why reflection?** The Cast SDK is opt-in (Gradle prop
 * `react_native_audio_player_enable_cast`). When disabled, the
 * `OptionsProvider` interface is *not* on the classpath — but a Kotlin
 * class that `implements` the interface would fail to compile. Instead we
 * declare this class to implement [Any] and rely on **Java method
 * dispatch** at runtime. The Cast framework looks up the class by name
 * (via the `<meta-data>` entry in the host app's `AndroidManifest.xml`)
 * and invokes the methods reflectively.
 *
 * Host apps that opt in must add the following meta-data to their
 * application manifest:
 *
 * ```xml
 * <meta-data
 *     android:name="com.google.android.gms.cast.framework.OPTIONS_PROVIDER_CLASS_NAME"
 *     android:value="com.doublesymmetry.trackplayer.cast.CastOptionsProviderImpl" />
 * ```
 *
 * Apps with custom Cast options (custom receiver app id, guest-mode
 * controls, etc.) should provide their own `OptionsProvider` and reference
 * that instead.
 */
@Suppress("unused")
class CastOptionsProviderImpl {
    /**
     * Mirrors `OptionsProvider#getCastOptions(Context)`. Returns a
     * default `CastOptions` configured for the system default Media
     * receiver. Bluetooth-permission-gated guest mode is *disabled by
     * default* — apps that need it should use their own provider.
     */
    fun getCastOptions(context: Context): Any? {
        return try {
            val builderCls = Class.forName(
                "com.google.android.gms.cast.framework.CastOptions\$Builder",
            )
            val mediaOptionsCls = Class.forName(
                "com.google.android.gms.cast.framework.media.CastMediaOptions\$Builder",
            )

            // CastMediaOptions.Builder().build()
            val mediaOptions = mediaOptionsCls
                .getConstructor()
                .newInstance()
            val mediaBuilt = mediaOptions.javaClass.getMethod("build").invoke(mediaOptions)

            // CastOptions.Builder()
            //   .setReceiverApplicationId(DEFAULT_MEDIA_RECEIVER_APPLICATION_ID)
            //   .setCastMediaOptions(...)
            //   .setEnableReconnectionService(true)
            //   .build()
            val builder = builderCls.getConstructor().newInstance()

            val defaultReceiverId = readStringConstant(
                "com.google.android.gms.cast.CastMediaControlIntent",
                "DEFAULT_MEDIA_RECEIVER_APPLICATION_ID",
            ) ?: "CC1AD845"

            builder.javaClass
                .getMethod("setReceiverApplicationId", String::class.java)
                .invoke(builder, defaultReceiverId)
            builder.javaClass
                .getMethod("setCastMediaOptions", mediaBuilt.javaClass)
                .invoke(builder, mediaBuilt)
            try {
                builder.javaClass
                    .getMethod("setEnableReconnectionService", Boolean::class.javaPrimitiveType)
                    .invoke(builder, true)
            } catch (_: NoSuchMethodException) {
                // older SDK lines don't expose this; safe to skip.
            }

            builder.javaClass.getMethod("build").invoke(builder)
        } catch (t: Throwable) {
            // If any of the reflection lookups fail we return null. The
            // Cast framework will still operate but with a default
            // configuration. This path is exercised when the SDK is
            // missing in dev builds where the host app references this
            // provider but didn't add the dep.
            null
        }
    }

    /**
     * Mirrors `OptionsProvider#getAdditionalSessionProviders(Context)`.
     * We return null to indicate "no extra providers" — the framework
     * will use the default media session provider.
     */
    @Suppress("UNUSED_PARAMETER")
    fun getAdditionalSessionProviders(context: Context): List<Any>? = null

    private fun readStringConstant(className: String, fieldName: String): String? {
        return try {
            val cls = Class.forName(className)
            val field = cls.getField(fieldName)
            field.get(null) as? String
        } catch (_: Throwable) {
            null
        }
    }
}
