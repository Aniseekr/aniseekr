import Foundation
import NitroModules
import Valhalla
import ValhallaConfigModels

/// valhalla-mobile behind Nitro. One engine at a time; `open` swaps the extract.
final class HybridWalkRouter: HybridWalkRouterSpec {
  private let lock = NSLock()
  private var engine: Valhalla?
  private var currentPath: String?

  var openPath: String? {
    lock.lock()
    defer { lock.unlock() }
    return currentPath
  }

  func open(tileExtractPath: String) throws {
    let url = URL(fileURLWithPath: tileExtractPath)
    guard FileManager.default.fileExists(atPath: url.path) else {
      throw RuntimeError.error(withMessage: "Tile extract not found: \(tileExtractPath)")
    }
    let config = try ValhallaConfig(tileExtractTar: url)
    let next = try Valhalla(config, configName: "walk-router.json")
    lock.lock()
    let previous = engine
    engine = next
    currentPath = tileExtractPath
    lock.unlock()
    previous?.close()
  }

  func route(requestJson: String) throws -> Promise<String> {
    lock.lock()
    let current = engine
    lock.unlock()
    guard let current else {
      throw RuntimeError.error(withMessage: "WalkRouter is not open")
    }
    return Promise.async {
      try current.route(rawRequest: requestJson)
    }
  }

  func close() throws {
    lock.lock()
    let previous = engine
    engine = nil
    currentPath = nil
    lock.unlock()
    previous?.close()
  }
}
