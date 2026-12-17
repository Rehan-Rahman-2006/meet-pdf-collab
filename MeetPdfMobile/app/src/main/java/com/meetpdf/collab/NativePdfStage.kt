package com.meetpdf.collab

import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.graphics.pdf.PdfRenderer
import android.os.Build
import android.os.Environment
import android.os.ParcelFileDescriptor
import android.provider.MediaStore
import android.widget.Toast
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.AutoFixHigh
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

private val PALETTE_COLORS = listOf(
    "#ef4444",
    "#facc15",
    "#3b82f6",
    "#22c55e",
    "#a855f7",
    "#111827"
)

private val SIZE_OPTIONS = listOf(
    Triple("S", 0.0028f, 0.016f),
    Triple("M", 0.005f, 0.025f),
    Triple("L", 0.009f, 0.038f)
)

@Composable
fun NativePdfStage(
    roomId: String,
    sessionToken: String,
    apiClient: MeetApiClient,
    doc: PdfDocumentMeta,
    strokes: List<PdfStroke>,
    liveStrokes: Map<String, PdfStroke>,
    remoteCursors: Map<String, RemoteCursor>,
    localUserId: String,
    localUserName: String,
    onPageChange: (Int) -> Unit,
    onStrokeLive: (PdfStroke) -> Unit,
    onStrokeCommit: (PdfStroke) -> Unit,
    onStrokeRemove: (List<String>) -> Unit,
    onPageClear: (Int) -> Unit,
    onPickNewPdf: () -> Unit,
    onClosePdf: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    var tool by remember { mutableStateOf(AnnotationTool.PENCIL) }
    var activeColor by remember { mutableStateOf("#ef4444") }
    var sizeIdx by remember { mutableIntStateOf(1) }

    var cachedPdfFile by remember(doc.docId) { mutableStateOf<File?>(null) }
    var pageBitmap by remember(doc.docId, doc.currentPage) { mutableStateOf<Bitmap?>(null) }
    var pageAspect by remember(doc.docId) { mutableFloatStateOf(0.77f) }
    var loadError by remember(doc.docId) { mutableStateOf<String?>(null) }
    var isExporting by remember { mutableStateOf(false) }

    var activeStroke by remember { mutableStateOf<PdfStroke?>(null) }
    var zoomScale by remember { mutableFloatStateOf(1f) }
    var panOffset by remember { mutableStateOf(Offset.Zero) }

    val currentPage = max(1, min(doc.currentPage, max(1, doc.pageCount)))

    // Download PDF once per docId into cacheDir
    LaunchedEffect(doc.docId) {
        loadError = null
        val cacheDir = File(context.cacheDir, "meet_pdfs").apply { mkdirs() }
        val localFile = File(cacheDir, "${doc.docId}.pdf")
        if (!localFile.exists() || localFile.length() == 0L) {
            val res = apiClient.downloadPdfBytes(roomId, sessionToken, doc.docId)
            res.onSuccess { bytes ->
                withContext(Dispatchers.IO) { localFile.writeBytes(bytes) }
                cachedPdfFile = localFile
            }.onFailure { err ->
                loadError = err.message ?: "Failed to load PDF"
            }
        } else {
            cachedPdfFile = localFile
        }
    }

    // Render active page bitmap via Android native PdfRenderer
    LaunchedEffect(cachedPdfFile, currentPage) {
        val file = cachedPdfFile ?: return@LaunchedEffect
        withContext(Dispatchers.IO) {
            try {
                ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                    PdfRenderer(pfd).use { renderer ->
                        val idx = (currentPage - 1).coerceIn(0, max(0, renderer.pageCount - 1))
                        renderer.openPage(idx).use { page ->
                            val targetW = 1440
                            val targetH = ((page.height.toFloat() / page.width.toFloat()) * targetW)
                                .roundToInt()
                                .coerceIn(400, 2800)
                            val bmp = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
                            bmp.eraseColor(android.graphics.Color.WHITE)
                            page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                            withContext(Dispatchers.Main) {
                                pageAspect = targetW.toFloat() / targetH.toFloat()
                                pageBitmap = bmp
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                withContext(Dispatchers.Main) {
                    loadError = "Unable to render PDF page: ${e.message}"
                }
            }
        }
    }

    val pageStrokes = remember(strokes, doc.docId, currentPage) {
        strokes.filter { it.docId == doc.docId && it.page == currentPage }
    }
    val pageLiveStrokes = remember(liveStrokes, doc.docId, currentPage) {
        liveStrokes.values.filter { it.docId == doc.docId && it.page == currentPage }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .clip(RoundedCornerShape(18.dp))
            .background(Color(0xFF17181B))
            .border(1.dp, Color(0xFF3C4043), RoundedCornerShape(18.dp))
    ) {
        // Row 1: File title, page switcher, save/upload/close
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0xFF202124))
                .padding(horizontal = 8.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                Text(
                    text = doc.fileName,
                    color = Color.White,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f, fill = false)
                )
                Spacer(modifier = Modifier.width(6.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color(0xFF2B2D31))
                ) {
                    IconButton(
                        onClick = { if (currentPage > 1) onPageChange(currentPage - 1) },
                        enabled = currentPage > 1,
                        modifier = Modifier.size(30.dp)
                    ) {
                        Icon(
                            Icons.AutoMirrored.Filled.KeyboardArrowLeft,
                            contentDescription = "Prev",
                            tint = if (currentPage > 1) Color.White else Color.Gray,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Text(
                        text = "$currentPage/${max(1, doc.pageCount)}",
                        color = Color.White,
                        fontSize = 11.sp,
                        modifier = Modifier.padding(horizontal = 4.dp)
                    )
                    IconButton(
                        onClick = { if (currentPage < doc.pageCount) onPageChange(currentPage + 1) },
                        enabled = currentPage < doc.pageCount,
                        modifier = Modifier.size(30.dp)
                    ) {
                        Icon(
                            Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = "Next",
                            tint = if (currentPage < doc.pageCount) Color.White else Color.Gray,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = {
                        val f = cachedPdfFile ?: return@IconButton
                        if (isExporting) return@IconButton
                        isExporting = true
                        scope.launch {
                            exportAnnotatedPdfOnAndroid(context, f, doc.fileName, strokes)
                            isExporting = false
                        }
                    },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        Icons.Default.Download,
                        contentDescription = "Save Annotated PDF",
                        tint = if (isExporting) Color.Gray else Color(0xFF8AB4F8),
                        modifier = Modifier.size(18.dp)
                    )
                }
                IconButton(onClick = onPickNewPdf, modifier = Modifier.size(34.dp)) {
                    Icon(
                        Icons.Default.UploadFile,
                        contentDescription = "Change PDF",
                        tint = Color(0xFF8AB4F8),
                        modifier = Modifier.size(18.dp)
                    )
                }
                IconButton(onClick = onClosePdf, modifier = Modifier.size(34.dp)) {
                    Icon(
                        Icons.Default.Close,
                        contentDescription = "Close PDF",
                        tint = Color(0xFFF28B82),
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }

        // Row 2: Pencil, Highlight, Eraser, Pan, Colors, Sizes, Undo, Clear
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(Color(0xFF202124))
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 8.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            ToolChip(
                selected = tool == AnnotationTool.POINTER,
                icon = Icons.Default.PanTool,
                label = "Zoom",
                selectedBg = Color(0xFF8AB4F8)
            ) { tool = AnnotationTool.POINTER }

            ToolChip(
                selected = tool == AnnotationTool.PENCIL,
                icon = Icons.Default.Edit,
                label = "Pencil",
                selectedBg = Color(0xFF8AB4F8)
            ) { tool = AnnotationTool.PENCIL }

            ToolChip(
                selected = tool == AnnotationTool.HIGHLIGHTER,
                icon = Icons.Default.AutoFixHigh,
                label = "Highlight",
                selectedBg = Color(0xFFFDE047)
            ) { tool = AnnotationTool.HIGHLIGHTER }

            ToolChip(
                selected = tool == AnnotationTool.ERASER,
                icon = Icons.Default.DeleteOutline,
                label = "Erase",
                selectedBg = Color(0xFFF28B82)
            ) { tool = AnnotationTool.ERASER }

            // Colors
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF2B2D31))
                    .padding(horizontal = 6.dp, vertical = 4.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                PALETTE_COLORS.forEach { hex ->
                    val parsed = parseHexColor(hex)
                    Box(
                        modifier = Modifier
                            .size(18.dp)
                            .clip(CircleShape)
                            .background(parsed)
                            .then(
                                if (activeColor == hex) {
                                    Modifier.border(2.dp, Color.White, CircleShape)
                                } else {
                                    Modifier
                                }
                            )
                            .clickable {
                                activeColor = hex
                                if (tool == AnnotationTool.POINTER || tool == AnnotationTool.ERASER) {
                                    tool = AnnotationTool.PENCIL
                                }
                            }
                    )
                }
            }

            // Sizes
            Row(
                modifier = Modifier
                    .clip(RoundedCornerShape(12.dp))
                    .background(Color(0xFF2B2D31))
                    .padding(2.dp),
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                SIZE_OPTIONS.forEachIndexed { idx, spec ->
                    Box(
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (sizeIdx == idx) Color(0xFF4A4E52) else Color.Transparent)
                            .clickable { sizeIdx = idx }
                            .padding(horizontal = 7.dp, vertical = 4.dp)
                    ) {
                        Text(spec.first, color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                    }
                }
            }

            // Undo my last stroke
            IconButton(
                onClick = {
                    val last = pageStrokes.lastOrNull { it.authorId == localUserId }
                    if (last != null) onStrokeRemove(listOf(last.id))
                },
                modifier = Modifier
                    .size(30.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xFF2B2D31))
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.Undo,
                    contentDescription = "Undo",
                    tint = Color.White,
                    modifier = Modifier.size(16.dp)
                )
            }

            // Clear current page
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xFF3B1E20))
                    .clickable { onPageClear(currentPage) }
                    .padding(horizontal = 8.dp, vertical = 5.dp)
            ) {
                Text("Clear", color = Color(0xFFF28B82), fontSize = 11.sp, fontWeight = FontWeight.Medium)
            }
        }

        // PDF Page + Drawing Canvas
        BoxWithConstraints(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .background(Color(0xFF111215))
                .clipToBounds(),
            contentAlignment = Alignment.Center
        ) {
            if (loadError != null) {
                Text(
                    text = loadError ?: "Error",
                    color = Color(0xFFF28B82),
                    fontSize = 13.sp,
                    modifier = Modifier.padding(16.dp)
                )
            } else if (pageBitmap == null) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    CircularProgressIndicator(color = Color(0xFF8AB4F8), modifier = Modifier.size(28.dp))
                    Spacer(modifier = Modifier.height(8.dp))
                    Text("Rendering PDF...", color = Color(0xFF9AA0A6), fontSize = 12.sp)
                }
            } else {
                val bmp = pageBitmap!!
                val density = LocalDensity.current
                val maxW = with(density) { maxWidth.toPx() }
                val maxH = with(density) { maxHeight.toPx() }
                val fittedW: Float
                val fittedH: Float
                if (maxW / maxH > pageAspect) {
                    fittedH = maxH
                    fittedW = fittedH * pageAspect
                } else {
                    fittedW = maxW
                    fittedH = fittedW / pageAspect
                }

                Box(
                    modifier = Modifier
                        .size(
                            width = with(density) { fittedW.toDp() },
                            height = with(density) { fittedH.toDp() }
                        )
                        .graphicsLayer {
                            scaleX = zoomScale
                            scaleY = zoomScale
                            translationX = panOffset.x
                            translationY = panOffset.y
                        }
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.White)
                        .then(
                            if (tool == AnnotationTool.POINTER) {
                                Modifier.pointerInput(Unit) {
                                    detectTransformGestures { _, pan, zoom, _ ->
                                        val nextScale = (zoomScale * zoom).coerceIn(1f, 3f)
                                        zoomScale = nextScale
                                        panOffset = if (nextScale <= 1.02f) {
                                            Offset.Zero
                                        } else {
                                            panOffset + pan
                                        }
                                    }
                                }
                            } else {
                                Modifier.pointerInput(doc.docId, currentPage, tool, activeColor, sizeIdx, pageStrokes) {
                                    val erasedSet = mutableSetOf<String>()
                                    var lastEmitMs = 0L
                                    awaitEachGesture {
                                        val down = awaitFirstDown()
                                        down.consume()
                                        val w = size.width.toFloat().coerceAtLeast(1f)
                                        val h = size.height.toFloat().coerceAtLeast(1f)
                                        val startPt = NormalizedPoint(
                                            (down.position.x / w).coerceIn(0f, 1f),
                                            (down.position.y / h).coerceIn(0f, 1f)
                                        )

                                        if (tool == AnnotationTool.ERASER) {
                                            erasedSet.clear()
                                            eraseNearPoint(startPt, pageStrokes, erasedSet, onStrokeRemove)
                                        } else {
                                            val spec = SIZE_OPTIONS[sizeIdx]
                                            val isHl = tool == AnnotationTool.HIGHLIGHTER
                                            val stroke = PdfStroke(
                                                id = UUID.randomUUID().toString(),
                                                docId = doc.docId,
                                                page = currentPage,
                                                tool = if (isHl) "highlighter" else "pencil",
                                                color = activeColor,
                                                width = if (isHl) spec.third else spec.second,
                                                points = listOf(startPt),
                                                authorId = localUserId,
                                                authorName = localUserName,
                                                createdAt = System.currentTimeMillis()
                                            )
                                            activeStroke = stroke
                                            onStrokeLive(stroke)
                                        }

                                        while (true) {
                                            val event = awaitPointerEvent()
                                            val change = event.changes.firstOrNull() ?: break
                                            if (!change.pressed) {
                                                change.consume()
                                                break
                                            }
                                            change.consume()
                                            val pt = NormalizedPoint(
                                                (change.position.x / w).coerceIn(0f, 1f),
                                                (change.position.y / h).coerceIn(0f, 1f)
                                            )
                                            if (tool == AnnotationTool.ERASER) {
                                                eraseNearPoint(pt, pageStrokes, erasedSet, onStrokeRemove)
                                            } else {
                                                val cur = activeStroke ?: continue
                                                val prev = cur.points.lastOrNull()
                                                if (prev == null || hypot(pt.x - prev.x, pt.y - prev.y) >= 0.0025f) {
                                                    val updated = cur.copy(points = cur.points + pt)
                                                    activeStroke = updated
                                                    val now = System.currentTimeMillis()
                                                    if (now - lastEmitMs >= 32L) {
                                                        lastEmitMs = now
                                                        onStrokeLive(updated)
                                                    }
                                                }
                                            }
                                        }

                                        val finished = activeStroke
                                        activeStroke = null
                                        if (finished != null && finished.points.isNotEmpty()) {
                                            onStrokeCommit(finished)
                                        }
                                    }
                                }
                            }
                        )
                ) {
                    Image(
                        bitmap = bmp.asImageBitmap(),
                        contentDescription = "PDF Page $currentPage",
                        contentScale = ContentScale.FillBounds,
                        modifier = Modifier.fillMaxSize()
                    )

                    Canvas(modifier = Modifier.fillMaxSize()) {
                        for (s in pageStrokes) {
                            drawComposeStroke(s)
                        }
                        for (s in pageLiveStrokes) {
                            drawComposeStroke(s)
                        }
                        activeStroke?.let { drawComposeStroke(it) }
                    }

                    // Remote live cursors
                    remoteCursors.values
                        .filter { it.participantId != localUserId && it.page == currentPage }
                        .forEach { cursor ->
                            val cColor = parseHexColor(cursor.color)
                            Box(
                                modifier = Modifier
                                    .offset {
                                        IntOffset(
                                            (cursor.x * fittedW).roundToInt(),
                                            (cursor.y * fittedH).roundToInt()
                                        )
                                    }
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(
                                        modifier = Modifier
                                            .size(10.dp)
                                            .clip(CircleShape)
                                            .background(cColor)
                                            .border(1.5.dp, Color.White, CircleShape)
                                    )
                                    Spacer(modifier = Modifier.width(3.dp))
                                    Box(
                                        modifier = Modifier
                                            .clip(RoundedCornerShape(4.dp))
                                            .background(cColor)
                                            .padding(horizontal = 4.dp, vertical = 1.dp)
                                    ) {
                                        Text(cursor.participantName, color = Color.White, fontSize = 9.sp)
                                    }
                                }
                            }
                        }
                }
            }
        }
    }
}

@Composable
private fun ToolChip(
    selected: Boolean,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    selectedBg: Color,
    onClick: () -> Unit
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) selectedBg else Color(0xFF2B2D31))
            .clickable { onClick() }
            .padding(horizontal = 8.dp, vertical = 5.dp)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = if (selected) Color(0xFF202124) else Color.White,
            modifier = Modifier.size(14.dp)
        )
        Spacer(modifier = Modifier.width(4.dp))
        Text(
            text = label,
            color = if (selected) Color(0xFF202124) else Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.Medium
        )
    }
}

private fun androidx.compose.ui.graphics.drawscope.DrawScope.drawComposeStroke(stroke: PdfStroke) {
    val pts = stroke.points
    if (pts.isEmpty()) return

    val color = parseHexColor(stroke.color)
    val alpha = if (stroke.tool == "highlighter") 0.36f else 0.96f
    val strokeW = max(2f, stroke.width * size.width)

    if (pts.size == 1) {
        drawCircle(
            color = color,
            radius = strokeW / 2f,
            center = Offset(pts[0].x * size.width, pts[0].y * size.height),
            alpha = alpha
        )
        return
    }

    val path = Path().apply {
        moveTo(pts[0].x * size.width, pts[0].y * size.height)
        for (i in 1 until pts.size - 1) {
            val midX = ((pts[i].x + pts[i + 1].x) / 2f) * size.width
            val midY = ((pts[i].y + pts[i + 1].y) / 2f) * size.height
            quadraticTo(
                pts[i].x * size.width,
                pts[i].y * size.height,
                midX,
                midY
            )
        }
        val last = pts.last()
        lineTo(last.x * size.width, last.y * size.height)
    }

    drawPath(
        path = path,
        color = color,
        alpha = alpha,
        style = Stroke(
            width = strokeW,
            cap = StrokeCap.Round,
            join = StrokeJoin.Round
        )
    )
}

private fun eraseNearPoint(
    pt: NormalizedPoint,
    pageStrokes: List<PdfStroke>,
    erasedSet: MutableSet<String>,
    onRemove: (List<String>) -> Unit
) {
    val hitIds = mutableListOf<String>()
    val threshold = 0.025f
    for (s in pageStrokes) {
        if (erasedSet.contains(s.id)) continue
        for (i in s.points.indices) {
            val a = s.points[i]
            val b = s.points[min(i + 1, s.points.size - 1)]
            if (distPointToSeg(pt, a, b) <= threshold + s.width / 2f) {
                hitIds.add(s.id)
                erasedSet.add(s.id)
                break
            }
        }
    }
    if (hitIds.isNotEmpty()) {
        onRemove(hitIds)
    }
}

private fun distPointToSeg(p: NormalizedPoint, a: NormalizedPoint, b: NormalizedPoint): Float {
    val dx = b.x - a.x
    val dy = b.y - a.y
    if (dx == 0f && dy == 0f) return hypot(p.x - a.x, p.y - a.y)
    val t = (((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)).coerceIn(0f, 1f)
    return hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

private fun parseHexColor(hex: String): Color {
    return try {
        Color(android.graphics.Color.parseColor(hex))
    } catch (_: Exception) {
        Color(0xFFEF4444)
    }
}

private suspend fun exportAnnotatedPdfOnAndroid(
    context: Context,
    sourcePdf: File,
    originalFileName: String,
    strokes: List<PdfStroke>
) {
    withContext(Dispatchers.IO) {
        try {
            val outDoc = PdfDocument()
            ParcelFileDescriptor.open(sourcePdf, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
                PdfRenderer(pfd).use { renderer ->
                    for (i in 0 until renderer.pageCount) {
                        renderer.openPage(i).use { srcPage ->
                            val w = srcPage.width * 2
                            val h = srcPage.height * 2
                            val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                            bmp.eraseColor(android.graphics.Color.WHITE)
                            srcPage.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_PRINT)

                            val pageInfo = PdfDocument.PageInfo.Builder(w, h, i + 1).create()
                            val outPage = outDoc.startPage(pageInfo)
                            val canvas = outPage.canvas
                            canvas.drawBitmap(bmp, 0f, 0f, null)
                            bmp.recycle()

                            val pageStrokes = strokes.filter { it.page == i + 1 }
                            for (s in pageStrokes) {
                                if (s.points.isEmpty()) continue
                                val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                                    style = Paint.Style.STROKE
                                    strokeCap = Paint.Cap.ROUND
                                    strokeJoin = Paint.Join.ROUND
                                    strokeWidth = max(2f, s.width * w)
                                    color = try {
                                        android.graphics.Color.parseColor(s.color)
                                    } catch (_: Exception) {
                                        android.graphics.Color.RED
                                    }
                                    alpha = if (s.tool == "highlighter") 92 else 245
                                }
                                val path = android.graphics.Path()
                                path.moveTo(s.points[0].x * w, s.points[0].y * h)
                                for (k in 1 until s.points.size) {
                                    path.lineTo(s.points[k].x * w, s.points[k].y * h)
                                }
                                canvas.drawPath(path, paint)
                            }
                            outDoc.finishPage(outPage)
                        }
                    }
                }
            }

            val base = originalFileName.replace(Regex("\\.pdf$", RegexOption.IGNORE_CASE), "")
                .replace(Regex("[\\\\/\\r\\n<>:\"|?*]"), "_")
                .ifBlank { "meeting" }
            val outName = "$base-annotated-${System.currentTimeMillis()}.pdf"

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, outName)
                    put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
                    put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                if (uri != null) {
                    context.contentResolver.openOutputStream(uri)?.use { outDoc.writeTo(it) }
                }
            } else {
                @Suppress("DEPRECATION")
                val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
                dir.mkdirs()
                FileOutputStream(File(dir, outName)).use { outDoc.writeTo(it) }
            }
            outDoc.close()

            withContext(Dispatchers.Main) {
                Toast.makeText(context, "Saved $outName to Downloads", Toast.LENGTH_LONG).show()
            }
        } catch (e: Exception) {
            withContext(Dispatchers.Main) {
                Toast.makeText(context, "Export failed: ${e.message}", Toast.LENGTH_LONG).show()
            }
        }
    }
}
