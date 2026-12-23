// Flytter bilen og kartet i samme takt, bilde for bilde. Kartets egen animasjon (animateCamera) kan ikke brukes til å
// følge bilen: på iPhone ser den bort fra varigheten og bremser ned og starter på nytt for hvert GPS-punkt, så det hakker.
import { useEffect, useRef, type RefObject } from "react";
import type MapView from "react-native-maps";
import { Bilglid, mellomKamera, mykt, type Bil, type Kamera } from "./glid";

/** Så lang tid bruker kartet når det skal vise noe annet, f.eks. fra hele veien til bilen. */
const OVERGANG_MS = 700;
/** Så lenge står kartet stille når en finger legges på det, så det rekker å bli et drag. */
const PAUSE_MS = 400;
/** Svarer ikke kartet på hvor det står, følger det bilen uten overgang. */
const SVARFRIST_MS = 500;

type Lytter = (bil: Bil, kartretning: number) => void;
export type Kartglid = { lytt: (f: Lytter) => () => void };

/** Hva kartet skal vise. `kamera` regnes ut for hvert bilde, og kartet glir over når `nokkel` endres. */
export type Kartvisning = { nokkel: string; kamera: (bil: Bil) => Kamera };

export function useKartglid(kart: RefObject<MapView | null>, bil: Bil | null, visning: Kartvisning | null) {
  const motor = useRef<Motor>(null);
  motor.current ??= new Motor(kart);
  const m = motor.current;
  useEffect(() => m.settBil(bil), [bil?.lat, bil?.lon, bil?.retning, bil?.fart]);
  useEffect(() => m.settVisning(visning), [visning?.nokkel]);
  useEffect(() => () => m.stopp(), []);
  return m;
}

class Motor implements Kartglid {
  private bil: Bilglid | null = null;
  private visning: Kartvisning | null = null;
  /** Kameraet kartet står på nå. Null når sjåføren har flyttet kartet selv. */
  private sist: Kamera | null = null;
  private overgang: { fra: Kamera; start: number } | null = null;
  /** Venter på svar fra kartet om hvor det står. */
  private venter = false;
  private pauseTil = 0;
  private kartretning = 0;
  private lyttere = new Set<Lytter>();
  private bilde = 0;

  constructor(private kart: RefObject<MapView | null>) {}

  lytt = (f: Lytter) => {
    this.lyttere.add(f);
    this.start();
    return () => void this.lyttere.delete(f);
  };

  settBil(bil: Bil | null) {
    if (!bil) return;
    if (this.bil) this.bil.nytt(bil, performance.now());
    else this.bil = new Bilglid(bil, performance.now());
    this.start();
  }

  settVisning(visning: Kartvisning | null) {
    this.visning = visning;
    if (!visning) {
      this.sist = null;
      this.overgang = null;
      return;
    }
    if (this.sist) this.overgang = { fra: this.sist, start: performance.now() };
    else void this.spor();
    this.start();
  }

  pause() {
    this.pauseTil = performance.now() + PAUSE_MS;
    this.start();
  }

  /** Kartet er flyttet av noe annet enn oss, så retningen må leses på nytt for at bilen skal peke riktig vei. */
  async kartetFlyttet() {
    if (this.visning) return;
    const k = await this.kartetsKamera();
    if (!k || this.visning) return;
    this.kartretning = k.heading;
    this.start();
  }

  stopp() {
    cancelAnimationFrame(this.bilde);
    this.bilde = 0;
  }

  private async spor() {
    if (this.venter) return;
    this.venter = true;
    const k = await this.kartetsKamera();
    this.venter = false;
    if (!this.visning) return;
    if (k) this.overgang = { fra: k, start: performance.now() };
    this.start();
  }

  private kartetsKamera(): Promise<Kamera | null> {
    const svar = this.kart.current?.getCamera().catch(() => null) ?? null;
    return Promise.race([svar, new Promise<null>((ok) => setTimeout(() => ok(null), SVARFRIST_MS))]);
  }

  private start() {
    if (!this.bilde) this.bilde = requestAnimationFrame(this.tegn);
  }

  private tegn = () => {
    this.bilde = 0;
    if (!this.bil) return;
    const t = performance.now();
    const bil = this.bil.ved(t);
    const pause = t < this.pauseTil;
    if (pause && this.sist) this.overgang = { fra: this.sist, start: this.pauseTil };
    if (this.visning && !this.venter && !pause) {
      let k = this.visning.kamera(bil);
      if (this.overgang) {
        const andel = Math.min(Math.max((t - this.overgang.start) / OVERGANG_MS, 0), 1);
        k = mellomKamera(this.overgang.fra, k, mykt(andel));
        if (andel === 1) this.overgang = null;
      }
      this.sist = k;
      this.kartretning = k.heading;
      this.kart.current?.setCamera(k);
    }
    this.lyttere.forEach((f) => f(bil, this.kartretning));
    if (pause || this.overgang || !this.bil.iRo(t)) this.start();
  };
}
