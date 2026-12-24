// Veien fram til neste sted, langs veinettet. Rene funksjoner uten native moduler.
import { framfor, peiling } from "./kjoring";
import { meter } from "./sporfilter";

export type P = { lat: number; lon: number };

const M_PER_GRAD = 111_320;
const RAD = Math.PI / 180;

/** Punktet på veien som er nærmest bilen, hvor langt unna det er, og resten av veien derfra. */
export function resten(vei: P[], pos: P): { vei: P[]; m: number; avvikM: number } {
  const kx = M_PER_GRAD * Math.cos(pos.lat * RAD);
  let best = { i: 0, p: vei[0], d: Infinity };
  for (let i = 1; i < vei.length; i++) {
    const ax = (vei[i - 1].lon - pos.lon) * kx;
    const ay = (vei[i - 1].lat - pos.lat) * M_PER_GRAD;
    const dx = (vei[i].lon - vei[i - 1].lon) * kx;
    const dy = (vei[i].lat - vei[i - 1].lat) * M_PER_GRAD;
    const l = dx * dx + dy * dy;
    const k = l === 0 ? 0 : Math.min(Math.max(-(ax * dx + ay * dy) / l, 0), 1);
    const d = Math.hypot(ax + k * dx, ay + k * dy);
    if (d < best.d)
      best = { i, p: { lat: vei[i - 1].lat + k * (vei[i].lat - vei[i - 1].lat), lon: vei[i - 1].lon + k * (vei[i].lon - vei[i - 1].lon) }, d };
  }
  const igjen = [best.p, ...vei.slice(best.i)];
  let m = 0;
  for (let i = 1; i < igjen.length; i++) m += meter(igjen[i - 1], igjen[i]);
  return { vei: igjen, m, avvikM: best.d };
}

/** Punktet `m` meter fram langs veien, eller enden når den er kortere. */
export function langs(vei: P[], m: number): P {
  for (let i = 1; i < vei.length; i++) {
    const d = meter(vei[i - 1], vei[i]);
    if (d >= m) return framfor(vei[i - 1], peiling(vei[i - 1], vei[i]), m);
    m -= d;
  }
  return vei[vei.length - 1];
}

/** Kameraet før turen: alle punktene med nord opp, i den synlige delen av kartet. */
export function punkterKamera(punkter: P[], skjerm: { hoyde: number; bredde: number; topp: number; ark: number; hoyre?: number }) {
  // Knappene til høyre dekker en stripe av kartet.
  const hoyre = skjerm.hoyre ?? 0;
  const lat = punkter.map((p) => p.lat);
  const lon = punkter.map((p) => p.lon);
  const [s, n, v, o] = [Math.min(...lat), Math.max(...lat), Math.min(...lon), Math.max(...lon)];
  const midt = { lat: (s + n) / 2, lon: (v + o) / 2 };
  const synlig = Math.max(skjerm.hoyde - skjerm.topp - skjerm.ark, 160);
  // Ikke nærmere enn at gatene rundt synes, også når det bare er ett sted.
  const skala = Math.max(((n - s) * M_PER_GRAD) / (synlig - 60), ((o - v) * M_PER_GRAD * Math.cos(midt.lat * RAD)) / (skjerm.bredde - hoyre - 90), 1);
  const mot = ((hoyre / 2) * skala) / (M_PER_GRAD * Math.cos(midt.lat * RAD));
  const ned = (skjerm.hoyde / 2 - (skjerm.topp + synlig / 2)) * skala;
  const synligM = skala * skjerm.hoyde;
  return {
    center: { latitude: midt.lat - ned / M_PER_GRAD, longitude: midt.lon + mot },
    heading: 0,
    mPerPunkt: skala,
    altitude: synligM / (2 * Math.tan(Math.PI / 12)),
    zoom: Math.log2((156_543 * Math.cos(midt.lat * RAD) * skjerm.hoyde) / synligM),
  };
}

/**
 * Kameraet før sjåføren har begynt å kjøre: hele veien til stedet, med bilen nederst og stedet øverst.
 */
export function veiKamera(vei: P[], skjerm: { hoyde: number; bredde: number; topp: number; ark: number }) {
  const fra = vei[0];
  const retning = peiling(fra, vei[vei.length - 1]);
  const kx = M_PER_GRAD * Math.cos(fra.lat * RAD);
  const [cos, sin] = [Math.cos(retning * RAD), Math.sin(retning * RAD)];
  // Meter til høyre for og framover fra bilen, sett i kjøreretningen.
  const xy = vei.map((p) => {
    const o = (p.lon - fra.lon) * kx;
    const n = (p.lat - fra.lat) * M_PER_GRAD;
    return [o * cos - n * sin, o * sin + n * cos];
  });
  const grense = (k: 0 | 1) => [Math.min(...xy.map((p) => p[k])), Math.max(...xy.map((p) => p[k]))];
  const [x0, x1] = grense(0);
  const [y0, y1] = grense(1);
  const synlig = Math.max(skjerm.hoyde - skjerm.topp - skjerm.ark, 160);
  // Luft til navnet over stedet og pilen under bilen.
  const skala = Math.max((y1 - y0) / (synlig - 110), (x1 - x0) / (skjerm.bredde - 120), 0.4);
  // Midten av den synlige delen, litt lavere så navnet får plass.
  const ned = (skjerm.hoyde / 2 - (skjerm.topp + synlig / 2 + 15)) * skala;
  const midt = framfor(framfor(fra, retning, (y0 + y1) / 2 - ned), retning + 90, (x0 + x1) / 2);
  const synligM = skala * skjerm.hoyde;
  return {
    center: { latitude: midt.lat, longitude: midt.lon },
    heading: retning,
    mPerPunkt: skala,
    altitude: synligM / (2 * Math.tan(Math.PI / 12)),
    zoom: Math.log2((156_543 * Math.cos(fra.lat * RAD) * skjerm.hoyde) / synligM),
  };
}
