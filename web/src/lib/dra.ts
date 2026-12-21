// Dra-og-slipp for lister med HTML5-API-et i nettleseren, uten bibliotek. Pilknappene ligger
// ved siden av for berøringsskjerm og tastatur.
import { useState, type DragEvent } from "react";

export function useDraOmsortering(flytt: (fra: number, til: number) => void) {
  const [fra, setFra] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const slutt = () => {
    setFra(null);
    setOver(null);
  };
  return {
    fra,
    over,
    /** Props for håndtaket: det er bare det som kan dras, så tekstfelt i raden virker som vanlig. */
    handtak: (i: number) => ({
      draggable: true,
      onDragStart: (e: DragEvent<HTMLElement>) => {
        setFra(i);
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(i));
        const rad = e.currentTarget.closest("li");
        if (rad) e.dataTransfer.setDragImage(rad, 16, 16);
      },
      onDragEnd: slutt,
    }),
    /** Props for raden: tar imot slippet. */
    rad: (i: number) => ({
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (fra === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (over !== i) setOver(i);
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        e.preventDefault();
        if (fra !== null && fra !== i) flytt(fra, i);
        slutt();
      },
    }),
  };
}
