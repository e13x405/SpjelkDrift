// Lupen over fingeren mens man drar i et punkt, så man ser nøyaktig hvor det havner. Fingeren dekker selve punktet.
import { useEffect, useRef } from "react";
import { useKart } from "../../../kart/Kart";
import { kartfarger } from "../../../kart/farger";

const STORRELSE = 132;
const FORSTORRING = 2;

export function Lupe() {
  const kart = useKart();
  const el = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!kart) return;
    const c = el.current!;
    const g = c.getContext("2d")!;
    const f = kartfarger();
    const boks = kart.getCanvasContainer();
    let punkt: Element | null = null;

    const vis = () => {
      if (!punkt) return;
      const [k, r] = [kart.getCanvas(), kart.getCanvasContainer().getBoundingClientRect()];
      const m = punkt.getBoundingClientRect();
      const [x, y] = [m.left + m.width / 2 - r.left, m.top + m.height / 2 - r.top];
      const skala = k.width / k.clientWidth;
      const side = STORRELSE / FORSTORRING;
      c.width = c.height = STORRELSE * skala;
      g.fillStyle = f.surface;
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(k, (x - side / 2) * skala, (y - side / 2) * skala, side * skala, side * skala, 0, 0, c.width, c.height);
      // Trådkorset er åpent på midten, så det ikke dekker det man sikter på.
      const midt = c.width / 2;
      for (const [farge, bredde] of [[f.bg, 4], [f.text, 1.5]] as const) {
        g.strokeStyle = farge;
        g.lineWidth = bredde * skala;
        g.beginPath();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          g.moveTo(midt + dx * 5 * skala, midt + dy * 5 * skala);
          g.lineTo(midt + dx * 16 * skala, midt + dy * 16 * skala);
        }
        g.stroke();
      }
      const oppe = y - STORRELSE - 44;
      c.style.transform = `translate(${Math.max(8, Math.min(k.clientWidth - STORRELSE - 8, x - STORRELSE / 2))}px, ${oppe < 8 ? y + 52 : oppe}px)`;
      c.style.opacity = "1";
    };
    const ned = (e: PointerEvent) => {
      const h = (e.target as Element | null)?.closest("[data-handtak]");
      if (e.pointerType !== "mouse" && e.isPrimary && h) punkt = h;
    };
    // Bildet av kartet kan bare leses rett etter at det er tegnet.
    const flytt = () => punkt && kart.triggerRepaint();
    const opp = () => {
      punkt = null;
      c.style.opacity = "0";
    };
    boks.addEventListener("pointerdown", ned);
    window.addEventListener("pointermove", flytt);
    window.addEventListener("pointerup", opp);
    window.addEventListener("pointercancel", opp);
    kart.on("render", vis);
    return () => {
      boks.removeEventListener("pointerdown", ned);
      window.removeEventListener("pointermove", flytt);
      window.removeEventListener("pointerup", opp);
      window.removeEventListener("pointercancel", opp);
      kart.off("render", vis);
    };
  }, [kart]);

  return (
    <canvas
      ref={el}
      aria-hidden
      style={{ width: STORRELSE, height: STORRELSE, opacity: 0 }}
      className="pointer-events-none absolute top-0 left-0 z-30 rounded-full border-4 border-bg outline outline-line"
    />
  );
}
