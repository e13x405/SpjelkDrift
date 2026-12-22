// PDF-er tegnet i nettleseren med pdf.js, som lastes først når den trengs.
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

export async function apnePdf(fil: Blob): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist");
  const { default: worker } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  return pdfjs.getDocument({ data: await fil.arrayBuffer() }).promise;
}

/** Tegner siden på et hvitt lerret. */
export async function tegnSide(side: PDFPageProxy, skala: number): Promise<HTMLCanvasElement> {
  const vp = side.getViewport({ scale: skala });
  const lerret = document.createElement("canvas");
  lerret.width = Math.round(vp.width);
  lerret.height = Math.round(vp.height);
  const g = lerret.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, lerret.width, lerret.height);
  await side.render({ canvas: lerret, canvasContext: g, viewport: vp }).promise;
  return lerret;
}

export interface PdfSide {
  /** Bildet av siden, som data-URL. */
  bilde: string;
  /** Teksten på siden, for skjermlesere. */
  tekst: string;
}

/** Alle sidene som bilder, `bredde` piksler brede. */
export async function pdfSider(fil: Blob, bredde: number): Promise<PdfSide[]> {
  const dok = await apnePdf(fil);
  try {
    const ut: PdfSide[] = [];
    for (let nr = 1; nr <= dok.numPages; nr++) {
      const side = await dok.getPage(nr);
      const lerret = await tegnSide(side, bredde / side.getViewport({ scale: 1 }).width);
      const innhold = await side.getTextContent();
      ut.push({
        bilde: lerret.toDataURL("image/png"),
        tekst: innhold.items.map((i) => ("str" in i ? i.str : "")).join(" "),
      });
    }
    return ut;
  } finally {
    void dok.loadingTask.destroy();
  }
}
