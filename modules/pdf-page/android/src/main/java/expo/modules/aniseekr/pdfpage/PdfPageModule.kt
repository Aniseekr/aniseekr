package expo.modules.aniseekr.pdfpage

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Renders one page of a local PDF to a JPEG file, so JS can show it as an
 * image and draw spot markers on top that follow pinch and pan exactly.
 */
class PdfPageModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AniseekrPdfPage")

    AsyncFunction("renderPage") { pdfUri: String, pageIndex: Int, maxSide: Double, outUri: String ->
      val pdf = File(Uri.parse(pdfUri).path ?: throw IllegalArgumentException("Not a file URI"))
      val out = File(Uri.parse(outUri).path ?: throw IllegalArgumentException("Not a file URI"))
      ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
        PdfRenderer(fd).use { renderer ->
          renderer.openPage(pageIndex).use { page ->
            val scale = maxSide / max(page.width, page.height)
            val width = (page.width * scale).roundToInt()
            val height = (page.height * scale).roundToInt()
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            try {
              bitmap.eraseColor(Color.WHITE)
              page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              out.parentFile?.mkdirs()
              val tmp = File(out.parentFile, "${out.name}.tmp")
              tmp.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
              if (!tmp.renameTo(out)) throw IllegalStateException("Could not write the page")
            } finally {
              bitmap.recycle()
            }
            mapOf("width" to width.toDouble(), "height" to height.toDouble())
          }
        }
      }
    }
  }
}
