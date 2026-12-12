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
}: {
  lon: number;
  lat: number;
  children: ReactNode;
  onKlikk?: () => void;
}) {
  const kart = useKart();
  const el = useRef<HTMLDivElement>(document.createElement("div"));
  const markor = useRef<maplibregl.Marker | null>(null);

  useEffect(() => {
    if (!kart) return;
    const m = new maplibregl.Marker({ element: el.current, anchor: "center" }).setLngLat([lon, lat]).addTo(kart);
    markor.current = m;
    return () => {
      m.remove();
    };
    // Posisjonen oppdateres i effekten under.
  }, [kart]);

  useEffect(() => {
    markor.current?.setLngLat([lon, lat]);
  }, [lon, lat]);

  useEffect(() => {
    const e = el.current;
    if (!onKlikk) return;
    e.style.cursor = "pointer";
    e.addEventListener("click", onKlikk);
    return () => e.removeEventListener("click", onKlikk);
  }, [onKlikk]);

  return createPortal(children, el.current);
}
