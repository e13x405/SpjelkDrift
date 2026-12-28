// Flisene i Kartverkets UTM-rutenett, for arbeidstrådene som leser kartet.
import { kartverketFlis } from "./kartverket";

export const FLIS = 256;
/** Hjørnet flisene telles fra, og meter per piksel på zoom 0. */
const [OST0, NORD0] = [-2_500_000, 9_045_984];
const MPP0 = 21_664;

export const mppPa = (z: number) => MPP0 / 2 ** z;
/** Piksler i hele rutenettet på zoom `z`, og tilbake. */
export const iPiksler = ([ost, nord]: [number, number], z: number): [number, number] => [(ost - OST0) / mppPa(z), (NORD0 - nord) / mppPa(z)];
export const fraPiksler = ([x, y]: [number, number], z: number): [number, number] => [OST0 + x * mppPa(z), NORD0 - y * mppPa(z)];

/** Beholder de siste `antall`, og prøver på nytt neste gang når noe feilet. */
export function husk<T>(lager: Map<string, Promise<T>>, nokkel: string, antall: number, lag: () => Promise<T>): Promise<T> {
  const svar = lager.get(nokkel) ?? lag();
  lager.delete(nokkel);
  lager.set(nokkel, svar);
  svar.catch(() => lager.delete(nokkel));
  if (lager.size > antall) lager.delete(lager.keys().next().value!);
  return svar;
}

/** Fargene i en flis, fire tall per piksel. Kartverket svarer 503 når det kommer mange på en gang, så da prøves det igjen. */
export async function hentFlis(lag: string, z: number, x: number, y: number): Promise<Uint8ClampedArray> {
  for (let forsok = 1; ; forsok++) {
    const r = await fetch(kartverketFlis(lag, z, x, y, "utm33n"));
    if (!r.ok) {
      if (r.status < 500 || forsok === 3) throw new Error(`Flis ${r.status}`);
      await new Promise((ferdig) => setTimeout(ferdig, 300 * forsok));
      continue;
    }
    const bilde = await createImageBitmap(await r.blob(), { colorSpaceConversion: "none" });
    const g = new OffscreenCanvas(FLIS, FLIS).getContext("2d", { willReadFrequently: true })!;
    g.drawImage(bilde, 0, 0, FLIS, FLIS);
    return g.getImageData(0, 0, FLIS, FLIS).data;
  }
}
