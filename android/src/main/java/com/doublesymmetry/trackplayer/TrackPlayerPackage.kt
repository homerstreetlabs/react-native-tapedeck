// Modified 2026-05-07 for react-native-audio-player: register CastButton view manager for feature C2
// Modified 2026-05-09 for react-native-audio-player: only register the
// `CastButtonViewManager` when `BuildConfig.ENABLE_CAST` is set, so the
// component name is absent from the Fabric component registry on builds
// without Cast — the JS-side `CastButton.android.tsx` then probes
// `UIManager.hasViewManagerConfig` and falls back to a hidden `<View/>`
// (A.1.b — Fabric-native view components).
package com.doublesymmetry.trackplayer

import com.doublesymmetry.trackplayer.cast.CastButtonViewManager
import com.doublesymmetry.trackplayer.module.MusicModule
import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager
import java.util.HashMap

class TrackPlayerPackage : BaseReactPackage() {
  override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? {
    return if (name == MusicModule.NAME) {
      MusicModule(reactContext)
    } else {
      null
    }
  }

  override fun createViewManagers(
    reactContext: ReactApplicationContext
  ): List<ViewManager<in Nothing, in Nothing>> {
    if (!BuildConfig.ENABLE_CAST) {
      return emptyList()
    }
    @Suppress("UNCHECKED_CAST")
    return listOf(CastButtonViewManager() as ViewManager<in Nothing, in Nothing>)
  }

  override fun getReactModuleInfoProvider(): ReactModuleInfoProvider {
    return ReactModuleInfoProvider {
      val moduleInfos: MutableMap<String, ReactModuleInfo> = HashMap()
      moduleInfos[MusicModule.NAME] = ReactModuleInfo(
        MusicModule.NAME,
        MusicModule.NAME,
        false,  // canOverrideExistingModule
        false,  // needsEagerInit
        false,  // isCxxModule
        true // isTurboModule
      )
      moduleInfos
    }
  }
}
