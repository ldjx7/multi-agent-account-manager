import * as pdfjs from "pdfjs-dist/build/pdf.min.mjs";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

let pdfWorkerConfigured = false;

function configurePdfWorker(): void {
  if (pdfWorkerConfigured) return;
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  pdfWorkerConfigured = true;
}

export async function renderPdfPages(
  bytes: Uint8Array
): Promise<{ pageCount: number; pages: string[] }> {
  configurePdfWorker();
  const loadingTask = pdfjs.getDocument({ data: bytes });
  const pages: string[] = [];
  try {
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;
    const limit = Math.min(pageCount, 30);
    for (let pageNum = 1; pageNum <= limit; pageNum += 1) {
      const page = await pdf.getPage(pageNum);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(2.2, Math.max(1.5, 1100 / Math.max(baseVp.width, 1)));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        await page.render({ canvas, viewport }).promise;
        const pageUrl = await new Promise<string>((resolve) => {
          canvas.toBlob(
            (blob) => {
              resolve(blob ? URL.createObjectURL(blob) : canvas.toDataURL("image/png"));
            },
            "image/png"
          );
        });
        pages.push(pageUrl);
      } finally {
        page.cleanup();
      }
    }
    return { pageCount, pages };
  } catch (err) {
    for (const pageUrl of pages) {
      if (pageUrl.startsWith("blob:")) URL.revokeObjectURL(pageUrl);
    }
    throw err;
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  try {
    configurePdfWorker();
    const loadingTask = pdfjs.getDocument({ data: bytes });
    try {
      const pdf = await loadingTask.promise;
      const maxPages = Math.min(pdf.numPages, 60);
      const chunks: string[] = [];
      let totalLen = 0;
      for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        try {
          const textContent = await page.getTextContent();
          const line = (textContent.items as Array<{ str?: string }>)
            .map((item) => item?.str ?? "")
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (line) {
            const part = `--- 第 ${pageNum} 页 ---\n${line}`;
            chunks.push(part);
            totalLen += part.length;
            if (totalLen >= 50_000) break;
          }
        } finally {
          page.cleanup();
        }
      }
      if (pdf.numPages > maxPages && chunks.length > 0) {
        chunks.push(`...（PDF 共 ${pdf.numPages} 页，已提取前 ${maxPages} 页）`);
      }
      return chunks.join("\n\n").slice(0, 50_000);
    } finally {
      await loadingTask.destroy().catch(() => {});
    }
  } catch {
    return "";
  }
}
