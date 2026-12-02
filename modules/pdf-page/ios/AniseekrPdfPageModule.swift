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

      guard let data = image.jpegData(compressionQuality: 0.85) else {
        throw PdfPageError("Could not encode the page")
      }
      try FileManager.default.createDirectory(
        at: outUrl.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: outUrl, options: .atomic)
      return ["width": Double(size.width), "height": Double(size.height)]
    }
  }
}

struct PdfPageError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}
