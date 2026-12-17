"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  FileUp,
  Highlighter,
  MousePointer2,
  Pencil,
  Redo2,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { exportAnnotatedPdf } from "@/lib/pdfExport";
import type {
  AnnotationTool,
  NormalizedPoint,
  PdfDocumentMeta,
  PdfStroke,
} from "@/lib/types";

interface RemoteCursor {
  participantId: string;
  participantName: string;
  page: number;
  x: number;
  y: number;
  color: string;
  updatedAt: number;
}

interface PdfStageProps {
  roomId: string;
  sessionToken: string;
  doc: PdfDocumentMeta;
  strokes: PdfStroke[];
  liveStrokes: Record<string, PdfStroke>;
  remoteCursors: Record<string, RemoteCursor>;
  localUserId: string;
  localUserName: string;
  onPageChange: (page: number) => void;
  onStrokeLive: (stroke: PdfStroke) => void;
  onStrokeCommit: (stroke: PdfStroke) => void;
  onStrokeRemove: (strokeIds: string[]) => void;
  onPageClear: (page: number) => void;
  onUploadNewPdf: (file: File) => void;
  onClosePdf: () => void;
  onCursorMove?: (page: number, x: number, y: number, color: string, active: boolean) => void;
  isUploading?: boolean;
}

const COLORS = [
  { label: "Red", value: "#ef4444" },
  { label: "Yellow", value: "#facc15" },
  { label: "Blue", value: "#3b82f6" },
  { label: "Green", value: "#22c55e" },
  { label: "Purple", value: "#a855f7" },
  { label: "Black", value: "#111827" },
];

const STROKE_SIZES = [
  { label: "Fine", pencil: 0.0025, highlighter: 0.015 },
  { label: "Medium", pencil: 0.0045, highlighter: 0.024 },
  { label: "Bold", pencil: 0.008, highlighter: 0.036 },
];

function distancePointToSegment(
  p: NormalizedPoint,
  a: NormalizedPoint,
  b: NormalizedPoint
) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))
  );
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  stroke: PdfStroke,
  canvasWidth: number,
  canvasHeight: number
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.globalAlpha = stroke.tool === "highlighter" ? 0.45 : 0.96;
  ctx.lineWidth = Math.max(1.5, stroke.width * canvasWidth);

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(
      pts[0].x * canvasWidth,
      pts[0].y * canvasHeight,
      ctx.lineWidth / 2,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0].x * canvasWidth, pts[0].y * canvasHeight);

  for (let i = 1; i < pts.length - 1; i++) {
    const midX = ((pts[i].x + pts[i + 1].x) / 2) * canvasWidth;
    const midY = ((pts[i].y + pts[i + 1].y) / 2) * canvasHeight;
    ctx.quadraticCurveTo(
      pts[i].x * canvasWidth,
      pts[i].y * canvasHeight,
      midX,
      midY
    );
  }

  const last = pts[pts.length - 1];
  ctx.lineTo(last.x * canvasWidth, last.y * canvasHeight);
  ctx.stroke();
  ctx.restore();
}

export default function PdfStage({
  roomId,
  sessionToken,
  doc,
  strokes,
  liveStrokes,
  remoteCursors,
  localUserId,
  localUserName,
  onPageChange,
  onStrokeLive,
  onStrokeCommit,
  onStrokeRemove,
  onPageClear,
  onUploadNewPdf,
  onClosePdf,
  onCursorMove,
  isUploading = false,
}: PdfStageProps) {
  const [tool, setTool] = useState<AnnotationTool>("pencil");
  const [color, setColor] = useState<string>("#ef4444");
  const [sizeIdx, setSizeIdx] = useState<number>(1);
  const [zoom, setZoom] = useState<number>(1);
  const [pageSize, setPageSize] = useState<{ width: number; height: number }>({
    width: 800,
    height: 1035,
  });
  const [pdfLoadError, setPdfLoadError] = useState<string | null>(null);
  const [pdfVersion, setPdfVersion] = useState<number>(0);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [redoStack, setRedoStack] = useState<PdfStroke[]>([]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const renderTaskRef = useRef<any>(null);
  const renderSeqRef = useRef<number>(0);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeStrokeRef = useRef<PdfStroke | null>(null);
  const isDrawingRef = useRef<boolean>(false);
  const lastLiveEmitRef = useRef<number>(0);
  const erasedIdsRef = useRef<Set<string>>(new Set());

  const currentPage = Math.max(1, Math.min(doc.currentPage, doc.pageCount || 1));

  // Load PDF document via pdfjs-dist when docId changes
  useEffect(() => {
    let cancelled = false;

    async function loadPdf() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const loadingTask = pdfjs.getDocument({
          url: `/api/pdf/${encodeURIComponent(doc.docId)}`,
          httpHeaders: {
            "x-meet-room": roomId,
            "x-meet-session": sessionToken,
          },
        });
        const loaded = await loadingTask.promise;
        if (cancelled) return;
        pdfDocRef.current = loaded;
        setPdfLoadError(null);
        setPdfVersion((v) => v + 1);
      } catch (err) {
        if (cancelled) return;
        console.error("Failed to load PDF:", err);
        setPdfLoadError("Could not render this PDF document.");
      }
    }

    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [doc.docId, roomId, sessionToken]);

  // Render the active page onto the background PDF canvas
  const renderPage = useCallback(async () => {
    const pdf = pdfDocRef.current;
    const canvas = pdfCanvasRef.current;
    const container = containerRef.current;
    if (!pdf || !canvas || !container) return;

    const seq = ++renderSeqRef.current;

    if (renderTaskRef.current) {
      try {
        renderTaskRef.current.cancel();
        await renderTaskRef.current.promise;
      } catch {
        // Ignore expected RenderingCancelledException
      }
      renderTaskRef.current = null;
    }

    if (seq !== renderSeqRef.current) return;

    try {
      const page = await pdf.getPage(currentPage);
      if (seq !== renderSeqRef.current) return;

      const unscaledViewport = page.getViewport({ scale: 1 });

      const availWidth = Math.max(240, container.clientWidth - 48);
      const baseScale = Math.min(1.6, availWidth / unscaledViewport.width);
      const cssScale = baseScale * zoom;
      const viewport = page.getViewport({ scale: cssScale });

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      setPageSize({
        width: Math.floor(viewport.width),
        height: Math.floor(viewport.height),
      });

      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const task = page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      });
      renderTaskRef.current = task;
      await task.promise;
      if (renderTaskRef.current === task) {
        renderTaskRef.current = null;
      }
    } catch (err: unknown) {
      if (
        err &&
        typeof err === "object" &&
        "name" in err &&
        err.name === "RenderingCancelledException"
      ) {
        return;
      }
      console.error("Failed to render PDF page:", err);
    }
  }, [currentPage, zoom]);

  useEffect(() => {
    renderPage();
  }, [renderPage, pdfVersion]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => renderPage());
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [renderPage]);

  // Strokes for current page
  const pageStrokes = useMemo(
    () =>
      strokes.filter((s) => s.docId === doc.docId && s.page === currentPage),
    [strokes, doc.docId, currentPage]
  );

  const pageLiveStrokes = useMemo(
    () =>
      Object.values(liveStrokes).filter(
        (s) => s.docId === doc.docId && s.page === currentPage
      ),
    [liveStrokes, doc.docId, currentPage]
  );

  // Redraw annotation overlay canvas whenever strokes or dimensions change
  const redrawAnnotations = useCallback(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = pageSize.width;
    const h = pageSize.height;

    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    for (const stroke of pageStrokes) {
      drawSmoothStroke(ctx, stroke, w, h);
    }
    for (const stroke of pageLiveStrokes) {
      drawSmoothStroke(ctx, stroke, w, h);
    }
    if (activeStrokeRef.current) {
      drawSmoothStroke(ctx, activeStrokeRef.current, w, h);
    }
  }, [pageSize.width, pageSize.height, pageStrokes, pageLiveStrokes]);

  useEffect(() => {
    redrawAnnotations();
  }, [redrawAnnotations]);

  const getNormalizedCoords = (
    e: React.PointerEvent<HTMLCanvasElement>
  ): NormalizedPoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const eraseAtPoint = (pt: NormalizedPoint) => {
    const hitIds: string[] = [];
    const threshold = 0.022;
    for (const s of pageStrokes) {
      if (erasedIdsRef.current.has(s.id)) continue;
      for (let i = 0; i < s.points.length; i++) {
        const a = s.points[i];
        const b = s.points[Math.min(i + 1, s.points.length - 1)];
        if (distancePointToSegment(pt, a, b) <= threshold + s.width / 2) {
          hitIds.push(s.id);
          erasedIdsRef.current.add(s.id);
          break;
        }
      }
    }
    if (hitIds.length > 0) {
      onStrokeRemove(hitIds);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === "pointer") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedCoords(e);

    if (tool === "eraser") {
      isDrawingRef.current = true;
      erasedIdsRef.current.clear();
      eraseAtPoint(pt);
      return;
    }

    const sizeSpec = STROKE_SIZES[sizeIdx] ?? STROKE_SIZES[1];
    const stroke: PdfStroke = {
      id: crypto.randomUUID(),
      docId: doc.docId,
      page: currentPage,
      tool,
      color,
      width: tool === "highlighter" ? sizeSpec.highlighter : sizeSpec.pencil,
      points: [pt],
      authorId: localUserId,
      authorName: localUserName,
      createdAt: Date.now(),
    };

    isDrawingRef.current = true;
    activeStrokeRef.current = stroke;
    redrawAnnotations();
    onStrokeLive(stroke);
    onCursorMove?.(currentPage, pt.x, pt.y, color, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pt = getNormalizedCoords(e);

    if (!isDrawingRef.current) {
      if (tool !== "pointer") {
        onCursorMove?.(currentPage, pt.x, pt.y, color, false);
      }
      return;
    }

    if (tool === "eraser") {
      eraseAtPoint(pt);
      return;
    }

    const current = activeStrokeRef.current;
    if (!current) return;

    const lastPt = current.points[current.points.length - 1];
    if (lastPt && Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 0.0025) {
      return;
    }

    current.points.push(pt);
    redrawAnnotations();

    const now = performance.now();
    if (now - lastLiveEmitRef.current >= 28) {
      lastLiveEmitRef.current = now;
      onStrokeLive({ ...current, points: [...current.points] });
      onCursorMove?.(currentPage, pt.x, pt.y, color, true);
    }
  };

  const finishStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (tool === "eraser") {
      erasedIdsRef.current.clear();
      return;
    }

    const current = activeStrokeRef.current;
    activeStrokeRef.current = null;
    if (current && current.points.length > 0) {
      setRedoStack([]);
      onStrokeCommit(current);
    }
    redrawAnnotations();
  };

  const handleUndoMyLast = () => {
    const myPageStrokes = pageStrokes.filter((s) => s.authorId === localUserId);
    const last = myPageStrokes[myPageStrokes.length - 1];
    if (last) {
      setRedoStack((prev) => [...prev.slice(-19), last]);
      onStrokeRemove([last.id]);
    }
  };

  const handleRedoMyLast = () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((prev) => prev.slice(0, -1));
    onStrokeCommit(last);
  };

  const handleExportPdf = async () => {
    try {
      setIsExporting(true);
      await exportAnnotatedPdf(
        doc.docId,
        doc.fileName,
        strokes,
        roomId,
        sessionToken
      );
    } catch (err) {
      console.error("Export failed:", err);
      alert("Could not export annotated PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  // Visible remote cursors on current page (pruned on interval in MeetRoom)
  const visibleCursors = Object.values(remoteCursors).filter(
    (c) => c.participantId !== localUserId && c.page === currentPage
  );

  return (
    <div className="flex flex-col h-full w-full bg-[#17181b] rounded-2xl border border-white/10 overflow-hidden shadow-2xl">
      {/* Top Collaborative PDF Toolbar */}
      <div className="flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 px-2.5 py-2 bg-[#202124] border-b border-white/10 overflow-x-auto">
        {/* Left: File badge + Page nav */}
        <div className="flex items-center gap-1.5 min-w-0 shrink-0">
          <div className="flex items-center gap-1.5 bg-white/5 px-2 py-1.5 rounded-lg border border-white/10 max-w-[160px] sm:max-w-[200px]">
            <Pencil className="w-3.5 h-3.5 text-[#8ab4f8] shrink-0" />
            <span className="text-xs font-medium text-white truncate" title={doc.fileName}>
              {doc.fileName}
            </span>
          </div>

          <div className="flex items-center gap-0.5 bg-white/5 rounded-lg p-0.5 border border-white/10">
            <button
              onClick={() => onPageChange(Math.max(1, currentPage - 1))}
              disabled={currentPage <= 1}
              className="p-1.5 rounded-md text-gray-200 hover:bg-white/10 disabled:opacity-35 transition"
              title="Previous page (syncs for everyone)"
              aria-label="Previous PDF page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs font-medium text-gray-200 px-1.5 tabular-nums whitespace-nowrap">
              {currentPage} / {doc.pageCount || 1}
            </span>
            <button
              onClick={() => onPageChange(Math.min(doc.pageCount || 1, currentPage + 1))}
              disabled={currentPage >= (doc.pageCount || 1)}
              className="p-1.5 rounded-md text-gray-200 hover:bg-white/10 disabled:opacity-35 transition"
              title="Next page (syncs for everyone)"
              aria-label="Next PDF page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center: Pencil, Highlighter, Eraser, Colors, Size, Undo, Redo */}
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-[#2b2d31] rounded-xl p-1 border border-white/10">
            <button
              onClick={() => setTool("pointer")}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                tool === "pointer"
                  ? "bg-[#8ab4f8] text-[#202124]"
                  : "text-gray-300 hover:bg-white/10"
              }`}
              title="Pointer / Scroll"
              aria-label="Pointer and scroll tool"
            >
              <MousePointer2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setTool("pencil")}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                tool === "pencil"
                  ? "bg-[#8ab4f8] text-[#202124]"
                  : "text-gray-300 hover:bg-white/10"
              }`}
              title="Pencil (everyone can draw)"
              aria-label="Pencil drawing tool"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Pencil</span>
            </button>
            <button
              onClick={() => setTool("highlighter")}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                tool === "highlighter"
                  ? "bg-[#fde047] text-[#202124]"
                  : "text-gray-300 hover:bg-white/10"
              }`}
              title="Highlighter"
              aria-label="Highlighter tool"
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Highlight</span>
            </button>
            <button
              onClick={() => setTool("eraser")}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                tool === "eraser"
                  ? "bg-[#f28b82] text-[#202124]"
                  : "text-gray-300 hover:bg-white/10"
              }`}
              title="Eraser"
              aria-label="Eraser tool"
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Color Palette */}
          <div className="flex items-center gap-1 bg-[#2b2d31] px-2 py-1.5 rounded-xl border border-white/10">
            {COLORS.map((c) => (
              <button
                key={c.value}
                onClick={() => {
                  setColor(c.value);
                  if (tool === "pointer" || tool === "eraser") setTool("pencil");
                }}
                className={`w-4 h-4 rounded-full transition-transform ${
                  color === c.value
                    ? "ring-2 ring-white ring-offset-2 ring-offset-[#2b2d31] scale-110"
                    : "hover:scale-110 opacity-85"
                }`}
                style={{ backgroundColor: c.value }}
                title={c.label}
                aria-label={`Color ${c.label}`}
              />
            ))}
          </div>

          {/* Stroke Thickness */}
          <div className="flex items-center gap-0.5 bg-[#2b2d31] px-1.5 py-1 rounded-xl border border-white/10">
            {STROKE_SIZES.map((s, idx) => (
              <button
                key={s.label}
                onClick={() => setSizeIdx(idx)}
                className={`px-1.5 py-1 rounded-lg text-[11px] font-medium transition ${
                  sizeIdx === idx
                    ? "bg-white/20 text-white"
                    : "text-gray-400 hover:text-white"
                }`}
                title={`${s.label} stroke`}
                aria-label={`${s.label} stroke thickness`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <button
            onClick={handleUndoMyLast}
            className="p-2 rounded-lg bg-[#2b2d31] text-gray-200 hover:bg-white/10 border border-white/10 transition"
            title="Undo your last stroke"
            aria-label="Undo your last stroke"
          >
            <Undo2 className="w-4 h-4" />
          </button>

          <button
            onClick={handleRedoMyLast}
            disabled={redoStack.length === 0}
            className="p-2 rounded-lg bg-[#2b2d31] text-gray-200 hover:bg-white/10 disabled:opacity-35 border border-white/10 transition"
            title="Redo your last undone stroke"
            aria-label="Redo last stroke"
          >
            <Redo2 className="w-4 h-4" />
          </button>

          <button
            onClick={() => onPageClear(currentPage)}
            className="p-2 rounded-lg bg-[#2b2d31] text-red-300 hover:bg-red-500/20 border border-white/10 transition"
            title="Clear all drawings on this page"
            aria-label="Clear all drawings on this page"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        {/* Right: Zoom, Export, Upload New, Close */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center bg-[#2b2d31] rounded-lg border border-white/10 p-0.5">
            <button
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
              className="p-1.5 text-gray-300 hover:text-white rounded-md hover:bg-white/10"
              title="Zoom out"
              aria-label="Zoom out PDF"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[11px] text-gray-300 px-1.5 tabular-nums whitespace-nowrap">
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.15).toFixed(2)))}
              className="p-1.5 text-gray-300 hover:text-white rounded-md hover:bg-white/10"
              title="Zoom in"
              aria-label="Zoom in PDF"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            onClick={handleExportPdf}
            disabled={isExporting}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#2b2d31] hover:bg-white/15 text-gray-200 border border-white/10 text-xs font-medium transition disabled:opacity-50"
            title="Download PDF with all drawings"
            aria-label="Save annotated PDF"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{isExporting ? "Saving..." : "Save PDF"}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            aria-label="Upload replacement PDF file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadNewPdf(file);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg bg-[#8ab4f8]/15 hover:bg-[#8ab4f8]/25 text-[#8ab4f8] border border-[#8ab4f8]/30 text-xs font-medium transition"
            title="Upload another PDF"
            aria-label="Change shared PDF"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{isUploading ? "Uploading..." : "Change PDF"}</span>
          </button>

          <button
            onClick={onClosePdf}
            className="p-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/25 transition"
            title="Stop sharing PDF"
            aria-label="Stop sharing PDF"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scrollable PDF + Interactive Canvas Stage */}
      <div
        ref={containerRef}
        className="relative flex-1 overflow-auto flex items-start p-4 sm:p-6 bg-[#111215]"
      >
        {pdfLoadError ? (
          <div className="m-auto text-center p-8 bg-[#202124] rounded-2xl border border-white/10 max-w-md">
            <p className="text-red-400 font-medium mb-2">{pdfLoadError}</p>
            <p className="text-xs text-gray-400">
              Try uploading another PDF using the Change PDF button above.
            </p>
          </div>
        ) : (
          <div
            className="relative mx-auto shadow-2xl rounded-lg overflow-hidden bg-white select-none shrink-0"
            style={{
              width: pageSize.width,
              height: pageSize.height,
            }}
          >
            <canvas ref={pdfCanvasRef} className="block" />
            <canvas
              ref={drawCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
              className={`absolute inset-0 w-full h-full touch-none ${
                tool === "pointer"
                  ? "cursor-default"
                  : tool === "eraser"
                  ? "cursor-cell"
                  : "cursor-crosshair"
              }`}
            />

            {/* Remote participant live drawing cursors */}
            {visibleCursors.map((cursor) => (
              <div
                key={cursor.participantId}
                className="pointer-events-none absolute -translate-x-1 -translate-y-1 transition-all duration-75"
                style={{
                  left: `${cursor.x * 100}%`,
                  top: `${cursor.y * 100}%`,
                }}
              >
                <div
                  className="w-3 h-3 rounded-full border-2 border-white shadow"
                  style={{ backgroundColor: cursor.color }}
                />
                <span
                  className="ml-2 -mt-1 inline-block px-1.5 py-0.5 rounded text-[10px] font-medium text-white shadow whitespace-nowrap"
                  style={{ backgroundColor: cursor.color }}
                >
                  {cursor.participantName}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Collaborative hint pill */}
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 pointer-events-none hidden sm:flex items-center gap-2 px-3 py-1 rounded-full bg-black/70 backdrop-blur border border-white/10 text-[11px] text-gray-300">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          <span>Shared PDF • Everyone in this meeting can draw & highlight live</span>
        </div>
      </div>
    </div>
  );
}
