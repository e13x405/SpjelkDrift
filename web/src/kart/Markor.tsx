// HTML-markør i kartet. Brukes der vi trenger tekst (nummer, navn), siden rasterkartet ikke har fonter.
import * as maplibregl from "maplibre-gl";
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { useKart } from "./Kart";

export function Markor({
  lon,
  lat,
  children,
  onKlikk,
  onFlytt,
}: {
  lon: number;
  lat: number;
  children: ReactNode;
  onKlikk?: () => void;
  /** Gjør at markøren kan dras. Kalles når den slippes. */
  onFlytt?: (lon: number, lat: number) => void;
}) {
  const kart = useKart();
  const el = useRef<HTMLDivElement>(document.createElement("div"));
  const markor = useRef<maplibregl.Marker | null>(null);
  const flytt = useRef(onFlytt);
  flytt.current = onFlytt;
  const kanDras = !!onFlytt;

  useEffect(() => {
    if (!kart) return;
    const m = new maplibregl.Marker({ element: el.current, anchor: "center", draggable: kanDras }).setLngLat([lon, lat]).addTo(kart);
    m.on("dragend", () => {
      const p = m.getLngLat();
      flytt.current?.(p.lng, p.lat);
    });
    markor.current = m;
    return () => {
      m.remove();
    };
    // Posisjonen oppdateres i effekten under.
  }, [kart, kanDras]);

  useEffect(() => {
    markor.current?.setLngLat([lon, lat]);
  }, [lon, lat]);

  useEffect(() => {
    const e = el.current;
    if (!onKlikk) return;
    e.style.cursor = "pointer";
    const klikk = (ev: Event) => {
      // Ellers får kartet under klikket også.
      ev.stopPropagation();
      onKlikk();
    };
    e.addEventListener("click", klikk);
    return () => e.removeEventListener("click", klikk);
  }, [onKlikk]);

  return createPortal(children, el.current);
}
