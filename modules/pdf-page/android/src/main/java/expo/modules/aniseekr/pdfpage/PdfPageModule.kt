package expo.modules.aniseekr.pdfpage

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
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

    // Page count and each page's size in PDF points.
    AsyncFunction("pageInfo") { pdfUri: String ->
      openRenderer(pdfUri) { renderer ->
        (0 until renderer.pageCount).map { index ->
          renderer.openPage(index).use { page ->
            mapOf("width" to page.width.toDouble(), "height" to page.height.toDouble())
          }
        }
      }
    }

    // The page's panels (tinted or inked blocks) as [x, y, w, h] in 0–1, in
    // reading order. Empty when it has none.
    AsyncFunction("detectRegions") { pdfUri: String, pageIndex: Int ->
      openRenderer(pdfUri) { renderer ->
        renderer.openPage(pageIndex).use { page -> detectPanels(page) }
      }
    }

    // A sharp crop of one page: region [x, y, w, h] (0–1, top-left origin)
    // drawn at outWidth × outHeight pixels. The region is one array because
    // Expo's Kotlin functions take at most 8 arguments.
    AsyncFunction("renderRegion") {
      pdfUri: String, pageIndex: Int, region: List<Double>,
      outWidth: Double, outHeight: Double, outUri: String ->
      require(region.size == 4) { "Region must be [x, y, w, h]" }
      val (x, y, w, h) = region
      require(w > 0 && h > 0 && outWidth >= 1 && outHeight >= 1) { "Empty region" }
      val out = File(Uri.parse(outUri).path ?: throw IllegalArgumentException("Not a file URI"))
      openRenderer(pdfUri) { renderer ->
        renderer.openPage(pageIndex).use { page ->
          val width = outWidth.roundToInt()
          val height = outHeight.roundToInt()
          val matrix = Matrix().apply {
            postTranslate((-x * page.width).toFloat(), (-y * page.height).toFloat())
            postScale((width / (w * page.width)).toFloat(), (height / (h * page.height)).toFloat())
          }
          val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
          try {
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            writeJpeg(bitmap, out)
          } finally {
            bitmap.recycle()
          }
          true
        }
      }
    }
  }

  /**
   * Panels of a printed map page, found as connected tinted or inked areas on
   * a coarse grid of a small render. Boxes mostly inside another merge into
   * it; specks and near-whole-page boxes are dropped.
   */
  private fun detectPanels(page: PdfRenderer.Page, side: Double = 640.0): List<List<Double>> {
    val k = side / max(page.width, page.height)
    val w = (page.width * k).roundToInt()
    val h = (page.height * k).roundToInt()
    if (w <= 16 || h <= 16) return emptyList()
    val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val px = IntArray(w * h)
    try {
      bitmap.eraseColor(Color.WHITE)
      page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
      bitmap.getPixels(px, 0, w, 0, 0, w, h)
    } finally {
      bitmap.recycle()
    }
    val edge = ArrayList<Int>()
    for (x in 0 until w) { edge.add(Color.red(px[x])); edge.add(Color.red(px[(h - 1) * w + x])) }
    edge.sort()
    val paper = edge[edge.size / 2]
    fun filled(i: Int): Boolean {
      val c = px[i]
      return abs(Color.red(c) - paper) > 10 || abs(Color.green(c) - paper) > 10 ||
        abs(Color.blue(c) - paper) > 10
    }
    val cell = max(3, (side / 160).toInt())
    val gw = w / cell
    val gh = h / cell
    val grid = BooleanArray(gw * gh)
    for (gy in 0 until gh) for (gx in 0 until gw) {
      var n = 0
      for (y in gy * cell until (gy + 1) * cell) for (x in gx * cell until (gx + 1) * cell) {
        if (filled(y * w + x)) n++
      }
      grid[gy * gw + gx] = n * 2 > cell * cell
    }
    val seen = BooleanArray(gw * gh)
    val rects = ArrayList<RectF>()
    for (start in 0 until gw * gh) {
      if (!grid[start] || seen[start]) continue
      val stack = ArrayDeque<Int>()
      stack.add(start)
      seen[start] = true
      var x0 = start % gw; var y0 = start / gw; var x1 = x0; var y1 = y0; var count = 0
      while (stack.isNotEmpty()) {
        val i = stack.removeLast()
        val x = i % gw
        val y = i / gw
        x0 = min(x0, x); y0 = min(y0, y); x1 = max(x1, x); y1 = max(y1, y); count++
        for ((dx, dy) in listOf(1 to 0, -1 to 0, 0 to 1, 0 to -1)) {
          val nx = x + dx
          val ny = y + dy
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue
          val j = ny * gw + nx
          if (grid[j] && !seen[j]) { seen[j] = true; stack.add(j) }
        }
      }
      if (count >= gw * gh * 0.015) {
        rects.add(RectF(
          x0.toFloat() / gw, y0.toFloat() / gh, (x1 + 1).toFloat() / gw, (y1 + 1).toFloat() / gh))
      }
    }
    var merged = true
    while (merged) {
      merged = false
      loop@ for (i in rects.indices) for (j in rects.indices) {
        if (i == j) continue
        val inter = RectF()
        if (inter.setIntersect(rects[i], rects[j])) {
          val smaller = min(area(rects[i]), area(rects[j]))
          if (area(inter) > 0.5f * smaller) {
            rects[i].union(rects[j])
            rects.removeAt(j)
            merged = true
            break@loop
          }
        }
      }
    }
    return rects
      .filter { area(it) < 0.8f }
      .sortedWith { a, b ->
        if (abs(a.top - b.top) > 0.08f) a.top.compareTo(b.top) else a.left.compareTo(b.left)
      }
      .map { listOf(it.left.toDouble(), it.top.toDouble(), it.width().toDouble(), it.height().toDouble()) }
  }

  private fun area(r: RectF) = r.width() * r.height()

  private fun <T> openRenderer(pdfUri: String, block: (PdfRenderer) -> T): T {
    val pdf = File(Uri.parse(pdfUri).path ?: throw IllegalArgumentException("Not a file URI"))
    return ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY).use { fd ->
      PdfRenderer(fd).use(block)
    }
  }

  private fun writeJpeg(bitmap: Bitmap, out: File) {
    out.parentFile?.mkdirs()
    val tmp = File(out.parentFile, "${out.name}.tmp")
    tmp.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, 85, it) }
    if (!tmp.renameTo(out)) throw IllegalStateException("Could not write the page")
  }
}
