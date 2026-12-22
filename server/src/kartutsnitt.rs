//! Kartutsnitt til PDF-er: regner ut hvilket område som skal vises, og henter Kartverkets kartfliser til det.
//!
//! Kartet er til å kjenne seg igjen på. Svarer ikke Kartverket, lages PDF-en uten bakgrunnskart.

use std::{
    collections::HashMap,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

/// Største zoom Kartverket har fliser for.
const MAX_ZOOM: u8 = 18;
/// Så mange piksler bredt skal bakgrunnen høyst være. Gir skarp utskrift uten at filen blir stor.
const MAX_WIDTH_PX: f64 = 1100.0;
const TILE_PX: f64 = 256.0;
/// Hele kartet må være hentet innen denne tiden, ellers lages PDF-en uten.
const TIMEOUT: Duration = Duration::from_secs(8);
const EARTH_M: f64 = 40_075_016.686;

/// Flisene som nettopp er hentet. Lederen blar mellom kunder og tar bort bilder i forhåndsvisningen, og da er det
/// de samme flisene om igjen. Holdes i minnet, på det meste rundt 20 MB.
type Tiles = HashMap<String, (Instant, Vec<u8>)>;
static CACHE: LazyLock<Mutex<Tiles>> = LazyLock::new(Mutex::default);
const CACHE_TIME: Duration = Duration::from_secs(60 * 60);
const CACHE_TILES: usize = 500;

fn cached(url: &str) -> Option<Vec<u8>> {
    let cache = CACHE.lock().ok()?;
    let (at, png) = cache.get(url)?;
    (at.elapsed() < CACHE_TIME).then(|| png.clone())
}

fn remember(url: String, png: Vec<u8>) {
    let Ok(mut cache) = CACHE.lock() else { return };
    if cache.len() >= CACHE_TILES {
        cache.retain(|_, (at, _)| at.elapsed() < CACHE_TIME);
        if cache.len() >= CACHE_TILES {
            cache.clear();
        }
    }
    cache.insert(url, (Instant::now(), png));
}

/// Et utsnitt i Web Mercator, der hele verden er 0–1 begge veier.
#[derive(Debug, Clone, Copy)]
pub struct Utsnitt {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// En kartflis med plass som andel av utsnittet (kan stikke utenfor kantene).
pub struct Flis {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub png: Vec<u8>,
}

fn mercator(lon: f64, lat: f64) -> (f64, f64) {
    let s = lat.clamp(-85.0, 85.0).to_radians().sin();
    (
        (lon + 180.0) / 360.0,
        0.5 - ((1.0 + s) / (1.0 - s)).ln() / (4.0 * std::f64::consts::PI),
    )
}

/// Meter per enhet i Mercator på denne høyden i kartet.
fn meters(y: f64) -> f64 {
    let lat = (std::f64::consts::PI * (1.0 - 2.0 * y)).sinh().atan();
    EARTH_M * lat.cos()
}

impl Utsnitt {
    /// Rommer alle punktene ([lon, lat]) med luft rundt. `aspect` er bredde delt på høyde.
    /// Aldri smalere enn `min_width_m`, så en liten gårdsplass vises sammen med veien utenfor.
    pub fn rundt(points: impl IntoIterator<Item = [f64; 2]>, aspect: f64, min_width_m: f64) -> Option<Utsnitt> {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
        for [lon, lat] in points {
            let (x, y) = mercator(lon, lat);
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
        if x0 > x1 {
            return None;
        }
        let (cx, cy) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
        let w = ((x1 - x0) * 1.25)
            .max((y1 - y0) * 1.25 * aspect)
            .max(min_width_m / meters(cy));
        let h = w / aspect;
        Some(Utsnitt {
            x: cx - w / 2.0,
            y: cy - h / 2.0,
            w,
            h,
        })
    }

    /// Plassen til et punkt som andel av bredde og høyde.
    pub fn plass(&self, lon: f64, lat: f64) -> (f64, f64) {
        let (x, y) = mercator(lon, lat);
        ((x - self.x) / self.w, (y - self.y) / self.h)
    }

    pub fn bredde_m(&self) -> f64 {
        self.w * meters(self.y + self.h / 2.0)
    }

    /// Zoomen og flisene (x, y) som dekker utsnittet.
    fn fliser(&self) -> (u8, Vec<(u32, u32)>) {
        let zoom = (MAX_WIDTH_PX / (TILE_PX * self.w))
            .log2()
            .floor()
            .clamp(0.0, MAX_ZOOM as f64) as u8;
        let n = f64::from(1u32 << zoom);
        let index = |v: f64| (v * n).floor().clamp(0.0, n - 1.0) as u32;
        let mut out = Vec::new();
        for y in index(self.y)..=index(self.y + self.h) {
            for x in index(self.x)..=index(self.x + self.w) {
                out.push((x, y));
            }
        }
        (zoom, out)
    }

    /// Henter bakgrunnskartet. `url` har {z}, {y} og {x}. None når ikke alle flisene kom, så kartet aldri
    /// får hvite felt som ser ut som om det ikke er noe der.
    pub async fn hent(&self, url: &str) -> Option<Vec<Flis>> {
        if url.is_empty() {
            return None;
        }
        let (zoom, fliser) = self.fliser();
        let client = reqwest::Client::new();
        let mut jobs = tokio::task::JoinSet::new();
        for (x, y) in fliser {
            let url = url
                .replace("{z}", &zoom.to_string())
                .replace("{y}", &y.to_string())
                .replace("{x}", &x.to_string());
            let client = client.clone();
            jobs.spawn(async move {
                if let Some(png) = cached(&url) {
                    return Ok((x, y, png));
                }
                let res = client.get(&url).timeout(TIMEOUT).send().await?;
                let png = res.error_for_status()?.bytes().await?.to_vec();
                remember(url, png.clone());
                Ok::<_, reqwest::Error>((x, y, png))
            });
        }
        let n = f64::from(1u32 << zoom);
        let mut out = Vec::new();
        while let Some(res) = jobs.join_next().await {
            match res {
                Ok(Ok((x, y, png))) => out.push(Flis {
                    x: (f64::from(x) / n - self.x) / self.w,
                    y: (f64::from(y) / n - self.y) / self.h,
                    w: 1.0 / n / self.w,
                    h: 1.0 / n / self.h,
                    png,
                }),
                Ok(Err(e)) => {
                    tracing::warn!(error = %e.without_url(), "bakgrunnskartet svarte ikke");
                    return None;
                }
                Err(_) => return None,
            }
        }
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utsnittet_rommer_punktene_og_har_riktig_form() {
        let u = Utsnitt::rundt([[10.39, 63.42], [10.41, 63.43]], 2.0, 160.0).unwrap();
        for (lon, lat) in [(10.39, 63.42), (10.41, 63.43)] {
            let (x, y) = u.plass(lon, lat);
            assert!((0.0..=1.0).contains(&x) && (0.0..=1.0).contains(&y));
        }
        // Nord er opp.
        assert!(u.plass(10.4, 63.43).1 < u.plass(10.4, 63.42).1);
        assert!((u.w / u.h - 2.0).abs() < 1e-9);
        assert!(Utsnitt::rundt([], 2.0, 160.0).is_none());
    }

    #[test]
    fn ett_punkt_gir_minste_bredde_og_faa_fliser() {
        let u = Utsnitt::rundt([[10.4, 63.4]], 2.0, 160.0).unwrap();
        assert!((u.bredde_m() - 160.0).abs() < 1.0, "{}", u.bredde_m());
        let (zoom, fliser) = u.fliser();
        assert_eq!(zoom, 18);
        assert!(fliser.len() <= 12, "{}", fliser.len());
        // Kjent flis: Trondheim sentrum på zoom 10.
        let (x, y) = mercator(10.4, 63.4);
        assert_eq!(((x * 1024.0) as u32, (y * 1024.0) as u32), (541, 276));
    }
}
