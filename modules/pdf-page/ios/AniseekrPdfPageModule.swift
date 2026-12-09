import ExpoModulesCore
import PDFKit
import UIKit

/// Renders one page of a local PDF to a JPEG file, so JS can show it as an
/// image and draw spot markers on top that follow pinch and pan exactly.
public class AniseekrPdfPageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AniseekrPdfPage")

    /// Page `pageIndex` (0-based) of `pdfUri`, scaled so its longer side is
    /// `maxSide` pixels, written to `outUri`. Returns the pixel size.
    AsyncFunction("renderPage") { (pdfUri: String, pageIndex: Int, maxSide: Double, outUri: String) throws -> [String: Double] in
      guard let pdfUrl = URL(string: pdfUri), let document = PDFDocument(url: pdfUrl) else {
        throw PdfPageError("Could not open the PDF")
      }
      guard let page = document.page(at: pageIndex) else {
        throw PdfPageError("No page \(pageIndex)")
      }
      guard let outUrl = URL(string: outUri), outUrl.isFileURL else {
        throw PdfPageError("Output must be a file URL")
      }

      let box = page.bounds(for: .cropBox)
      let quarterTurned = page.rotation % 180 != 0
      let width = quarterTurned ? box.height : box.width
      let height = quarterTurned ? box.width : box.height
      let scale = maxSide / max(width, height)
      let size = CGSize(width: (width * scale).rounded(), height: (height * scale).rounded())

      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: size))
        let cg = context.cgContext
        // PDF space is bottom-up; draw(with:to:) applies the page rotation.
        cg.translateBy(x: 0, y: size.height)
        cg.scaleBy(x: size.width / width, y: -size.height / height)
        page.draw(with: .cropBox, to: cg)
      }

      try writeJpeg(image, to: outUrl)
      return ["width": Double(size.width), "height": Double(size.height)]
    }

    /// Page count and each page's size in PDF points, rotation applied.
    AsyncFunction("pageInfo") { (pdfUri: String) throws -> [[String: Double]] in
      let document = try openDocument(pdfUri)
      return (0..<document.pageCount).compactMap { index in
        guard let page = document.page(at: index) else { return nil }
        let size = displayedSize(page)
        return ["width": Double(size.width), "height": Double(size.height)]
      }
    }

    /// The page's panels (tinted or inked blocks) as `[x, y, w, h]` in 0–1
    /// of the displayed page, in reading order. Empty when it has none.
    AsyncFunction("detectRegions") { (pdfUri: String, pageIndex: Int) throws -> [[Double]] in
      let document = try openDocument(pdfUri)
      guard let page = document.page(at: pageIndex) else {
        throw PdfPageError("No page \(pageIndex)")
      }
      return detectPanels(page).map { [Double($0.minX), Double($0.minY), Double($0.width), Double($0.height)] }
    }

    /// A sharp crop of page `pageIndex`: the region `[x, y, w, h]` (0–1 of the
    /// displayed page, top-left origin) drawn at `outWidth × outHeight` pixels.
    AsyncFunction("renderRegion") {
      (pdfUri: String, pageIndex: Int, region: [Double],
       outWidth: Double, outHeight: Double, outUri: String) throws -> Bool in
      guard region.count == 4 else { throw PdfPageError("Region must be [x, y, w, h]") }
      let (x, y, w, h) = (region[0], region[1], region[2], region[3])
      let document = try openDocument(pdfUri)
      guard let page = document.page(at: pageIndex) else {
        throw PdfPageError("No page \(pageIndex)")
      }
      guard let outUrl = URL(string: outUri), outUrl.isFileURL else {
        throw PdfPageError("Output must be a file URL")
      }
      guard w > 0, h > 0, outWidth >= 1, outHeight >= 1 else {
        throw PdfPageError("Empty region")
      }
      let pageSize = displayedSize(page)
      let size = CGSize(width: outWidth.rounded(), height: outHeight.rounded())
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
        UIColor.white.setFill()
        context.fill(CGRect(origin: .zero, size: size))
        let cg = context.cgContext
        // Flip to PDF's bottom-up space, scale the region to the output, and
        // move the region's bottom-left corner to the origin.
        cg.translateBy(x: 0, y: size.height)
        cg.scaleBy(x: size.width / (w * pageSize.width), y: -size.height / (h * pageSize.height))
        cg.translateBy(x: -x * pageSize.width, y: -(1 - y - h) * pageSize.height)
        page.draw(with: .cropBox, to: cg)
      }
      try writeJpeg(image, to: outUrl)
      return true
    }
  }
}

private func openDocument(_ pdfUri: String) throws -> PDFDocument {
  guard let pdfUrl = URL(string: pdfUri), let document = PDFDocument(url: pdfUrl) else {
    throw PdfPageError("Could not open the PDF")
  }
  return document
}

private func displayedSize(_ page: PDFPage) -> CGSize {
  let box = page.bounds(for: .cropBox)
  return page.rotation % 180 != 0
    ? CGSize(width: box.height, height: box.width)
    : CGSize(width: box.width, height: box.height)
}

private func writeJpeg(_ image: UIImage, to outUrl: URL) throws {
  guard let data = image.jpegData(compressionQuality: 0.85) else {
    throw PdfPageError("Could not encode the page")
  }
  try FileManager.default.createDirectory(
    at: outUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
  try data.write(to: outUrl, options: .atomic)
}

struct PdfPageError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}

/// Panels of a printed map page, found as connected tinted or inked areas on a
/// coarse grid of a small render. Boxes mostly inside another merge into it;
/// specks and near-whole-page boxes are dropped.
private func detectPanels(_ page: PDFPage, side: Double = 640) -> [CGRect] {
  let size = displayedSize(page)
  let k = side / max(size.width, size.height)
  let W = Int((size.width * k).rounded()), H = Int((size.height * k).rounded())
  guard W > 16, H > 16 else { return [] }
  var px = [UInt8](repeating: 255, count: W * H * 4)
  let drawn: Bool = px.withUnsafeMutableBytes { raw in
    guard let ctx = CGContext(
      data: raw.baseAddress, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W * 4,
      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
    else { return false }
    ctx.setFillColor(UIColor.white.cgColor)
    ctx.fill(CGRect(x: 0, y: 0, width: W, height: H))
    // CG is bottom-up and the bitmap's first row is its top, so the page's
    // top lands in row 0 with a plain scale.
    ctx.scaleBy(x: CGFloat(k), y: CGFloat(k))
    page.draw(with: .cropBox, to: ctx)
    return true
  }
  guard drawn else { return [] }

  var edge: [Int] = []
  for x in 0..<W { edge.append(Int(px[x * 4])); edge.append(Int(px[((H - 1) * W + x) * 4])) }
  edge.sort()
  let paper = edge[edge.count / 2]
  func filled(_ i: Int) -> Bool {
    abs(Int(px[i * 4]) - paper) > 10 || abs(Int(px[i * 4 + 1]) - paper) > 10
      || abs(Int(px[i * 4 + 2]) - paper) > 10
  }
  let cell = max(3, Int(side / 160))
  let gw = W / cell, gh = H / cell
  var grid = [Bool](repeating: false, count: gw * gh)
  for gy in 0..<gh {
    for gx in 0..<gw {
      var n = 0
      for y in (gy * cell)..<((gy + 1) * cell) {
        for x in (gx * cell)..<((gx + 1) * cell) where filled(y * W + x) { n += 1 }
      }
      grid[gy * gw + gx] = n * 2 > cell * cell
    }
  }
  var seen = [Bool](repeating: false, count: gw * gh)
  var rects: [CGRect] = []
  for start in 0..<(gw * gh) where grid[start] && !seen[start] {
    var stack = [start]
    seen[start] = true
    var x0 = start % gw, y0 = start / gw, x1 = x0, y1 = y0, count = 0
    while let i = stack.popLast() {
      let x = i % gw, y = i / gw
      x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y); count += 1
      for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
        let nx = x + dx, ny = y + dy
        guard nx >= 0, ny >= 0, nx < gw, ny < gh else { continue }
        let j = ny * gw + nx
        if grid[j] && !seen[j] { seen[j] = true; stack.append(j) }
      }
    }
    if Double(count) >= Double(gw * gh) * 0.015 {
      rects.append(CGRect(
        x: Double(x0) / Double(gw), y: Double(y0) / Double(gh),
        width: Double(x1 - x0 + 1) / Double(gw), height: Double(y1 - y0 + 1) / Double(gh)))
    }
  }
  var merged = true
  while merged {
    merged = false
    outer: for i in rects.indices {
      for j in rects.indices where i != j {
        let inter = rects[i].intersection(rects[j])
        let smaller = min(rects[i].width * rects[i].height, rects[j].width * rects[j].height)
        if !inter.isNull && inter.width * inter.height > 0.5 * smaller {
          rects[i] = rects[i].union(rects[j])
          rects.remove(at: j)
          merged = true
          break outer
        }
      }
    }
  }
  return rects
    .filter { $0.width * $0.height < 0.8 }
    .sorted { abs($0.minY - $1.minY) > 0.08 ? $0.minY < $1.minY : $0.minX < $1.minX }
}
