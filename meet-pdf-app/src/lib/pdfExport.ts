import { PDFDocument, rgb, LineCapStyle } from "pdf-lib";
import type { PdfStroke } from "./types";

function hexToRgb(hex: string) {
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return rgb(0.94, 0.27, 0.27);
  }
  const num = parseInt(hex.slice(1), 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(r, g, b);
}

function sanitizeDownloadBaseName(fileName: string): string {
  const withoutExt = fileName.replace(/\.pdf$/i, "");
  const clean = withoutExt.replace(/[\\/\0\r\n<>:"|?*]/g, "_").trim();
  return clean ? clean.slice(0, 120) : "document";
}

export async function exportAnnotatedPdf(
  docId: string,
  fileName: string,
  strokes: PdfStroke[],
  roomId: string,
  sessionToken: string
) {
  const response = await fetch(`/api/pdf/${encodeURIComponent(docId)}`, {
    headers: {
      "x-meet-room": roomId,
      "x-meet-session": sessionToken,
    },
  });
  if (!response.ok) {
    throw new Error("Failed to fetch original PDF for export");
  }

  const originalBytes = await response.arrayBuffer();
  const pdfDoc = await PDFDocument.load(originalBytes);
  const pages = pdfDoc.getPages();

  for (const stroke of strokes) {
    if (stroke.points.length < 2) continue;
    const page = pages[stroke.page - 1];
    if (!page) continue;

    const { width, height } = page.getSize();
    const color = hexToRgb(stroke.color);
    const thickness = Math.max(1, stroke.width * width);
    const opacity = stroke.tool === "highlighter" ? 0.35 : 1;

    for (let i = 1; i < stroke.points.length; i++) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      page.drawLine({
        start: {
          x: prev.x * width,
          y: height - prev.y * height,
        },
        end: {
          x: curr.x * width,
          y: height - curr.y * height,
        },
        thickness,
        color,
        opacity,
        lineCap: LineCapStyle.Round,
      });
    }
  }

  const annotatedBytes = await pdfDoc.save();
  const base = sanitizeDownloadBaseName(fileName);
  const outName = `${base}-annotated.pdf`;

  // Use native Android bridge when running inside the Android APK WebView
  const androidBridge = (
    window as unknown as {
      AndroidPdfBridge?: { saveBase64Pdf?: (b64: string, name: string) => void };
    }
  ).AndroidPdfBridge;

  if (androidBridge?.saveBase64Pdf) {
    const bytes = new Uint8Array(annotatedBytes);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    androidBridge.saveBase64Pdf(btoa(binary), outName);
    return;
  }

  const blob = new Blob([new Uint8Array(annotatedBytes)], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = outName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
