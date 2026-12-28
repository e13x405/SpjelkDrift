// Fra piksler til ringer: følger kanten rundt hver flate i et bilde, og tar bort punkter som ikke trengs.

export type Ring = [number, number][];

/**
 * Følger kanten mellom piksler, med flaten på høyre side. `navn` sier hvilken flate hver piksel hører til, og 0 er ingen.
 * Hvert punkt har med hvilken flate som ligger på andre siden av streken etter det. Den ytre ringen får positivt areal og
 * hullene negativt.
 */
export function omriss(navn: ArrayLike<number>, b: number, h: number): { n: number; ring: [number, number, number][] }[] {
  const hos = (x: number, y: number) => (x >= 0 && y >= 0 && x < b && y < h ? navn[y * b + x] : 0);
  const gatt = new Uint8Array(navn.length);
  const ut: { n: number; ring: [number, number, number][] }[] = [];
  const [dx, dy] = [[1, 0, -1, 0], [0, 1, 0, -1]];
  /** Pikselen på venstre side av neste steg, sett fra (x, y) i retning r. */
  const andre = (x: number, y: number, r: number) => hos(x + (r === 0 || r === 1 ? 0 : -1), y + (r === 1 || r === 2 ? 0 : -1));
  for (let y0 = 0; y0 < h; y0++)
    for (let x0 = 0; x0 < b; x0++) {
      const n = navn[y0 * b + x0];
      if (!n || gatt[y0 * b + x0] || hos(x0, y0 - 1) === n) continue;
      const ring: [number, number, number][] = [];
      let [x, y, r] = [x0, y0, 0];
      let nabo = -1;
      do {
        const her = andre(x, y, r);
        // Et punkt der kanten svinger, og der en ny nabo tar over.
        if (her !== nabo || ring.length === 0 || ring[ring.length - 1][0] !== x || ring[ring.length - 1][1] !== y) ring.push([x, y, her]);
        nabo = her;
        if (r === 0) gatt[y * b + x] = 1;
        x += dx[r];
        y += dy[r];
        const hoyre = hos(x + (r === 0 || r === 3 ? 0 : -1), y + (r === 0 || r === 1 ? 0 : -1)) === n;
        const venstre = hos(x + (r === 0 || r === 1 ? 0 : -1), y + (r === 1 || r === 2 ? 0 : -1)) === n;
        if (!hoyre) r = (r + 1) % 4;
        else if (venstre) r = (r + 3) % 4;
      } while (x !== x0 || y !== y0 || r !== 0);
      ut.push({ n, ring });
    }
  return ut;
}

export const ringareal = (r: Ring) => r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0) / 2;

/** Færre punkter (Douglas-Peucker). Endene står. Er de samme punkt, deles linja først i det som ligger lengst unna. */
export function forenkleLinje(l: Ring, tol: number): Ring {
  const n = l.length - 1;
  const behold = new Set([0, n]);
  const stabel: [number, number][] = [];
  if (l[0][0] === l[n][0] && l[0][1] === l[n][1]) {
    const c = l.reduce((s, q, i) => (Math.hypot(q[0] - l[0][0], q[1] - l[0][1]) > Math.hypot(l[s][0] - l[0][0], l[s][1] - l[0][1]) ? i : s), 0);
    behold.add(c);
    stabel.push([0, c], [c, n]);
  } else stabel.push([0, n]);
  while (stabel.length) {
    const [i, j] = stabel.pop()!;
    const [[ax, ay], [bx, by]] = [l[i], l[j]];
    const m = Math.hypot(bx - ax, by - ay) || 1;
    let [best, hvor] = [tol, -1];
    for (let k = i + 1; k < j; k++) {
      const d = Math.abs((l[k][0] - ax) * (by - ay) - (l[k][1] - ay) * (bx - ax)) / m;
      if (d > best) [best, hvor] = [d, k];
    }
    if (hvor < 0) continue;
    behold.add(hvor);
    stabel.push([i, hvor], [hvor, j]);
  }
  return [...behold].sort((p, q) => p - q).map((i) => l[i]);
}
