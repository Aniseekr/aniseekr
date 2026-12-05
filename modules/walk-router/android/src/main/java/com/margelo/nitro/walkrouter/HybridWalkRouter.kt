package com.margelo.nitro.walkrouter

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.Promise
import com.valhalla.valhalla.Valhalla
import com.valhalla.valhalla.config.ValhallaConfigFactory
import com.valhalla.valhalla.config.ValhallaConfigManager
import com.valhalla.valhalla.files.ValhallaFile
import java.io.File

/** valhalla-mobile behind Nitro. One engine at a time; `open` swaps the extract. */
@DoNotStrip
@Keep
class HybridWalkRouter : HybridWalkRouterSpec() {
  private val lock = Any()
  private var engine: Valhalla? = null
  private var currentPath: String? = null

  override val openPath: String?
    get() = synchronized(lock) { currentPath }

  override fun open(tileExtractPath: String) {
    if (!File(tileExtractPath).exists()) {
      throw Error("Tile extract not found: $tileExtractPath")
    }
    val context = NitroModules.applicationContext
      ?: throw Error("WalkRouter has no application context")
    val config = ValhallaConfigFactory.usingTileExtract(tileExtractPath)
    val configFile = ValhallaFile(context, "walk-router.json")
    val next = Valhalla(context, config, ValhallaConfigManager(context, configFile))
    val previous = synchronized(lock) {
      val old = engine
      engine = next
      currentPath = tileExtractPath
      old
    }
    previous?.close()
  }

  override fun route(requestJson: String): Promise<String> {
    val current = synchronized(lock) { engine } ?: throw Error("WalkRouter is not open")
    return Promise.async { current.routeRaw(requestJson) }
  }

  override fun close() {
    val previous = synchronized(lock) {
      val old = engine
      engine = null
      currentPath = null
      old
    }
    previous?.close()
  }
}
