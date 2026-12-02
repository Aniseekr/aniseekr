// Text boxes from a rendered PDF page, for official maps whose text is outlined
// (no text layer). macOS Vision, Japanese first.
//
//   swift scripts/official-map-anchors/ocr.swift page.png
//
// Prints JSON lines: {"text": "...", "box": [x0, y0, x1, y1]} with the box as
// fractions of the image, top-left origin.
import Foundation
import Vision
import AppKit
import CoreML

let path = CommandLine.arguments[1]
guard let image = NSImage(contentsOfFile: path),
      let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("cannot read \(path)\n".data(using: .utf8)!)
  exit(1)
}

// Vision downsamples large images, so small pin numbers vanish. Read the page
// in overlapping tiles and drop the duplicates the overlaps produce.
let tile = 1400
let overlap = 200
let width = cg.width
let height = cg.height
var seen: [(String, CGFloat, CGFloat)] = []

func recognize(_ image: CGImage) throws -> [VNRecognizedTextObservation] {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["ja-JP", "en-US"]
  request.usesLanguageCorrection = false
  request.minimumTextHeight = 0
  // The Neural Engine path fails in sandboxed shells; the CPU gives the same text.
  for (stage, devices) in (try? request.supportedComputeStageDevices) ?? [:] {
    let cpu = devices.first { device in
      if case .cpu = device { return true }
      return false
    }
    if let cpu { request.setComputeDevice(cpu, for: stage) }
  }
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  return request.results ?? []
}

var y = 0
while y < height {
  var x = 0
  while x < width {
    let rect = CGRect(x: x, y: y, width: min(tile, width - x), height: min(tile, height - y))
    if let crop = cg.cropping(to: rect) {
      for observation in try recognize(crop) {
        guard let text = observation.topCandidates(1).first?.string else { continue }
        let b = observation.boundingBox
        // Vision boxes are bottom-left origin within the tile.
        let x0 = (rect.minX + b.minX * rect.width) / CGFloat(width)
        let x1 = (rect.minX + b.maxX * rect.width) / CGFloat(width)
        let y0 = (rect.minY + (1 - b.maxY) * rect.height) / CGFloat(height)
        let y1 = (rect.minY + (1 - b.minY) * rect.height) / CGFloat(height)
        let cx = (x0 + x1) / 2
        let cy = (y0 + y1) / 2
        let dup = seen.contains { $0.0 == text && abs($0.1 - cx) < 0.005 && abs($0.2 - cy) < 0.005 }
        if dup { continue }
        seen.append((text, cx, cy))
        let row: [String: Any] = ["text": text, "box": [x0, y0, x1, y1]]
        let data = try JSONSerialization.data(withJSONObject: row)
        print(String(data: data, encoding: .utf8)!)
      }
    }
    x += tile - overlap
  }
  y += tile - overlap
}
