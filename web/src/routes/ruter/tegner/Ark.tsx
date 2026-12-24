// Panelet med ruta. På stor skjerm flyter det over kartet. På telefon er det et ark man drar opp og ned med fingeren.
import { useRef, useState, type ReactNode } from "react";

/** Toppen av arket, som alltid synes på telefon. */
export const ARK_TOPP = 92;

export function Ark({ apen, onApen, topp, children }: { apen: boolean; onApen: (a: boolean) => void; topp: ReactNode; children: ReactNode }) {
  const ark = useRef<HTMLDivElement>(null);
  const [drar, setDrar] = useState<number | null>(null);
  const start = useRef<{ y: number; t: number; hoyde: number } | null>(null);
  const flyttet = useRef(false);

  return (
    <div
      ref={ark}
      style={{ "--ark": drar === null ? (apen ? "0px" : `calc(100% - ${ARK_TOPP}px)`) : `${drar}px` } as React.CSSProperties}
      className={
        "z-20 flex flex-col border border-line bg-bg absolute max-lg:inset-x-0 max-lg:bottom-0 max-lg:h-[82%] max-lg:translate-y-(--ark) max-lg:rounded-t-[28px] max-lg:border-b-0 " +
        "lg:top-3 lg:left-3 lg:max-h-[calc(100%-1.5rem)] lg:w-88 lg:rounded-card " +
        (drar === null ? "max-lg:motion-safe:transition-transform max-lg:motion-safe:duration-300 max-lg:motion-safe:ease-[cubic-bezier(0.2,0.9,0.25,1)]" : "")
      }
    >
      <div
        className="shrink-0 max-lg:touch-none"
        onPointerDown={(e) => {
          if (window.matchMedia("(min-width: 1024px)").matches || !e.isPrimary) return;
          flyttet.current = false;
          start.current = { y: e.clientY, t: performance.now(), hoyde: ark.current!.offsetHeight - ARK_TOPP };
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s) return;
          const d = e.clientY - s.y;
          if (!flyttet.current && Math.abs(d) < 6) return;
          if (!flyttet.current) e.currentTarget.setPointerCapture(e.pointerId);
          flyttet.current = true;
          setDrar(Math.max(0, Math.min(s.hoyde, (apen ? 0 : s.hoyde) + d)));
        }}
        onPointerUp={(e) => {
          const s = start.current;
          start.current = null;
          if (!s || !flyttet.current) return;
          const d = e.clientY - s.y;
          const fart = d / Math.max(1, performance.now() - s.t);
          setDrar(null);
          // Et raskt sveip vinner over hvor langt man kom.
          onApen(Math.abs(fart) > 0.35 ? fart < 0 : apen ? d < s.hoyde / 2 : -d > s.hoyde / 2);
        }}
        onPointerCancel={() => {
          start.current = null;
          setDrar(null);
        }}
        onClickCapture={(e) => {
          if (!flyttet.current) return;
          flyttet.current = false;
          e.stopPropagation();
        }}
      >
        <button type="button" aria-expanded={apen} aria-label={apen ? "Vis kartet" : "Vis ruta"} onClick={() => onApen(!apen)} className="flex h-5 w-full items-center justify-center lg:hidden">
          <span className="h-1.5 w-10 rounded-full bg-line" />
        </button>
        {topp}
      </div>
      <div inert={!apen && window.matchMedia("(max-width: 1023px)").matches} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
