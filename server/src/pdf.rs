//! Enkle PDF-dokumenter i SpjelkDrift-design (A4, Inter, Miami-blå), laget på serveren uten
//! eksterne tjenester. Brukes til avtaler, og senere rapporter.
//!
//! Oppsettet er bevisst enkelt: tekst flyter nedover siden med linjebryting, og en ny side
//! startes når det ikke er plass. Sidetall og bunntekst legges på til slutt.

use std::sync::{Arc, LazyLock};

use krilla::{
    Document, SerializeSettings,
    color::rgb,
    configure::{ConfigurationBuilder, PdfVersion},
    geom::{PathBuilder, Point, Rect, Size},
    image::Image,
    metadata::Metadata,
    num::NormalizedF32,
    page::PageSettings,
    paint::{Fill, FillRule, LineCap, LineJoin, Stroke, StrokeDash},
    pdf::PdfDocument,
    surface::Surface,
    text::{Font, TextDirection},
};
use krilla_svg::{SurfaceExt, SvgSettings};

static REGULAR: &[u8] = include_bytes!("../assets/fonts/Inter-Regular.otf");
static SEMIBOLD: &[u8] = include_bytes!("../assets/fonts/Inter-SemiBold.otf");
static BOLD: &[u8] = include_bytes!("../assets/fonts/Inter-Bold.otf");
static LOGO: &str = include_str!("../assets/spjelkdrift-logo-lys.svg");
/// Ikonet alene, midt i QR-koder.
static ICON: &str = include_str!("../assets/spjelkdrift-ikon.svg");
/// Bredde og høyde på logoen (viewBox), for plassering.
const LOGO_SIZE: (f32, f32) = (514.0, 120.0);

/// Farger fra `packages/theme/tokens.json` (lyst tema). En test sjekker at de er like.
pub mod color {
    pub const TEXT: &str = "#1C1C1C";
    pub const MUTED: &str = "#666A70";
    pub const LINE: &str = "#E4E6EA";
    pub const ACTION: &str = "#0AA2D0";
    pub const ON_ACTION: &str = "#04212C";
    /// Lysegrå flate, brukt bak tabelloverskrifter.
    pub const SURFACE: &str = "#F7F8FA";
    pub const LINK: &str = "#006E8F";
    /// I orden.
    pub const OK: &str = "#1E7B4A";
    /// Avvik.
    pub const CRIT: &str = "#B42318";
    pub const BG: &str = "#FFFFFF";
    pub const OK_BG: &str = "#E4F5EA";
    pub const CRIT_BG: &str = "#FDECEA";
    pub const ACCENT_BG: &str = "#E3F5FF";
}

const PAGE_W: f32 = 595.0;
const PAGE_H: f32 = 842.0;
/// Marg på sidene (ca. 20 mm).
pub const MARGIN: f32 = 57.0;
const TOP: f32 = 62.0;
const BOTTOM: f32 = PAGE_H - 70.0;
/// Bredden tekst kan bruke.
pub const CONTENT_W: f32 = PAGE_W - 2.0 * MARGIN;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Weight {
    Regular,
    SemiBold,
    Bold,
}

impl Weight {
    fn data(self) -> &'static [u8] {
        match self {
            Weight::Regular => REGULAR,
            Weight::SemiBold => SEMIBOLD,
            Weight::Bold => BOLD,
        }
    }
}

static FACES: LazyLock<[ttf_parser::Face<'static>; 3]> =
    LazyLock::new(|| [REGULAR, SEMIBOLD, BOLD].map(|d| ttf_parser::Face::parse(d, 0).expect("Inter kan leses")));

/// Bredden av teksten i punkter. Uten kerning, som er godt nok til linjebryting.
pub fn text_width(text: &str, weight: Weight, size: f32) -> f32 {
    let face = &FACES[weight as usize];
    let units: u32 = text
        .chars()
        .map(|c| {
            face.glyph_index(c)
                .and_then(|g| face.glyph_hor_advance(g))
                .unwrap_or(face.units_per_em() / 2) as u32
        })
        .sum();
    units as f32 * size / face.units_per_em() as f32
}

fn is_bullet(line: &str) -> bool {
    line.starts_with("- ") || line.starts_with("• ") || line.starts_with("* ")
}

/// Bryter teksten i linjer som får plass i `width`. Linjeskift i teksten beholdes.
pub fn wrap(text: &str, weight: Weight, size: f32, width: f32) -> Vec<String> {
    let mut lines = Vec::new();
    for para in text.split('\n') {
        let mut line = String::new();
        for word in para.split_whitespace() {
            let candidate = if line.is_empty() {
                word.to_string()
            } else {
                format!("{line} {word}")
            };
            if text_width(&candidate, weight, size) <= width || line.is_empty() {
                line = candidate;
            } else {
                lines.push(std::mem::take(&mut line));
                line = word.to_string();
            }
        }
        lines.push(line);
    }
    lines
}

#[derive(Debug, Clone)]
enum Op {
    Text {
        x: f32,
        y: f32,
        weight: Weight,
        size: f32,
        color: &'static str,
        text: String,
    },
    Rect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        color: &'static str,
    },
    Logo {
        x: f32,
        y: f32,
        h: f32,
    },
    /// Kundens egen logo, med plass `w` x `h`.
    OrgLogo {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
    },
    Image {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        img: Image,
    },
    /// Avrundet firkant. `r` er hjørneradius.
    RoundRect {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        r: f32,
        color: &'static str,
    },
    /// SpjelkDrift-ikonet, `side` punkter bredt og høyt.
    Icon {
        x: f32,
        y: f32,
        side: f32,
    },
    /// Fylt sirkel med sentrum i (x, y).
    Dot {
        x: f32,
        y: f32,
        r: f32,
        color: &'static str,
    },
    /// Streker gjennom punktene, tegnet som én flate så de ikke blir mørkere der de krysser.
    Lines {
        lines: Vec<Vec<(f32, f32)>>,
        width: f32,
        color: &'static str,
        opacity: f32,
        dashed: bool,
    },
    /// Innhold som klippes til firkanten.
    Clip {
        x: f32,
        y: f32,
        w: f32,
        h: f32,
        ops: Vec<Op>,
    },
}

/// Et kart til en rapport. Alle plasser er andeler av kartets bredde og høyde (0–1).
#[derive(Default)]
pub struct MapDrawing {
    /// Kartfliser som PNG: x, y, bredde, høyde og bildet. Tom: grå bunn.
    pub tiles: Vec<([f32; 4], Vec<u8>)>,
    /// Kreditering av bakgrunnskartet, nede til høyre.
    pub credit: &'static str,
    /// Omrisset av stedene.
    pub outlines: Vec<Vec<(f32, f32)>>,
    /// Sporet, ett ledd per sammenhengende strekning. Ett punkt alene blir en prikk.
    pub track: Vec<Vec<(f32, f32)>>,
    /// Bredden på usikkerhetsbåndet rundt sporet, som andel av kartets bredde.
    pub band: Option<f32>,
    /// Hull i sporet, stiplet.
    pub gaps: Vec<Vec<(f32, f32)>>,
    /// Merker med nummer eller uten tekst.
    pub markers: Vec<(f32, f32, String)>,
    /// Skjæret der bilen sist var: et punkt litt før, som gir retningen, og selve punktet.
    pub blade: Option<((f32, f32), (f32, f32))>,
    /// Hvor mange meter kartet er bredt, til målestokken.
    pub width_m: f32,
}

/// En prikk på en tegning, som andel av tegningens bredde og høyde (0–1).
pub struct PlanDot {
    pub fx: f32,
    pub fy: f32,
    pub color: &'static str,
    /// Hul ring: ikke kontrollert.
    pub hollow: bool,
    /// Tekst ved siden av prikken, f.eks. «Slange 3».
    pub label: Option<String>,
}

/// Oppsett for SVG med Inter som skrift, så tekst i en logo blir tegnet (vi har ingen systemskrifter).
fn svg_options() -> usvg::Options<'static> {
    let mut db = usvg::fontdb::Database::new();
    for data in [REGULAR, SEMIBOLD, BOLD] {
        db.load_font_data(data.to_vec());
    }
    db.set_sans_serif_family("Inter");
    db.set_serif_family("Inter");
    db.set_monospace_family("Inter");
    usvg::Options {
        font_family: "Inter".into(),
        fontdb: Arc::new(db),
        ..usvg::Options::default()
    }
}

/// En bedrifts egen logo, som PNG, JPEG eller SVG.
pub enum OrgLogo {
    Raster(Image),
    Svg(Box<usvg::Tree>),
}

impl OrgLogo {
    /// Leser logoen. Gir feil hvis filen ikke er et bilde vi kan bruke.
    pub fn parse(content_type: &str, data: &[u8]) -> anyhow::Result<OrgLogo> {
        let raster = |img: Result<Image, String>| img.map(OrgLogo::Raster).map_err(|e| anyhow::anyhow!(e));
        match content_type {
            "image/png" => raster(Image::from_png(data.to_vec().into(), true)),
            "image/jpeg" => raster(Image::from_jpeg(data.to_vec().into(), true)),
            "image/svg+xml" => {
                let tree = usvg::Tree::from_data(data, &svg_options())?;
                Ok(OrgLogo::Svg(Box::new(tree)))
            }
            _ => anyhow::bail!("ukjent bildetype"),
        }
    }

    /// Bredde delt på høyde.
    pub fn aspect(&self) -> f32 {
        let (w, h) = match self {
            OrgLogo::Raster(img) => {
                let (w, h) = img.size();
                (w as f32, h as f32)
            }
            OrgLogo::Svg(tree) => (tree.size().width(), tree.size().height()),
        };
        if h > 0.0 { w / h } else { 1.0 }
    }
}

/// En etikett med QR-kode: modulene rad for rad og bredden. Øverst det universelle navnet (f.eks. «Brannslange»),
/// så stedet, så QR-koden og til slutt en kort ID til å lese opp eller skrive inn.
pub struct Label {
    pub dark: Vec<bool>,
    pub width: usize,
    pub title: String,
    pub sub: String,
    pub code: String,
}

/// Hvor noe havnet i dokumentet: siden (fra 1), og plassen som andel av sidens bredde og høyde.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Spot {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// En kolonne i en tabell.
pub struct Column<'a> {
    pub title: &'a str,
    pub width: f32,
    pub right: bool,
}

/// Dokumentet som bygges opp. Koordinater i punkter fra øvre venstre hjørne.
pub struct Pdf {
    title: String,
    footer: String,
    pages: Vec<Vec<Op>>,
    y: f32,
    org_logo: Option<OrgLogo>,
    branded: bool,
    blade: bool,
}

fn rgb(hex: &str) -> rgb::Color {
    let v = u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0);
    rgb::Color::new((v >> 16) as u8, (v >> 8) as u8, v as u8)
}

fn fill(hex: &str) -> Fill {
    Fill {
        paint: rgb(hex).into(),
        opacity: NormalizedF32::ONE,
        rule: FillRule::NonZero,
    }
}

impl Pdf {
    /// Nytt dokument. `footer` står nederst til venstre på hver side.
    pub fn new(title: impl Into<String>, footer: impl Into<String>) -> Self {
        Pdf {
            title: title.into(),
            footer: footer.into(),
            pages: vec![Vec::new()],
            y: TOP,
            org_logo: None,
            branded: true,
            blade: false,
        }
    }

    /// All tekst i dokumentet, for tester av hva som er med og ikke.
    #[cfg(test)]
    pub fn plain_text(&self) -> String {
        fn collect(ops: &[Op], out: &mut Vec<String>) {
            for op in ops {
                match op {
                    Op::Text { text, .. } => out.push(text.clone()),
                    Op::Clip { ops, .. } => collect(ops, out),
                    _ => {}
                }
            }
        }
        let mut out = vec![self.title.clone(), self.footer.clone()];
        self.pages.iter().for_each(|p| collect(p, &mut out));
        out.join(" ")
    }

    fn ops(&mut self) -> &mut Vec<Op> {
        self.pages.last_mut().expect("minst én side")
    }

    /// Starter en ny side hvis det ikke er `h` punkter igjen.
    pub fn ensure(&mut self, h: f32) {
        if self.y + h > BOTTOM {
            self.pages.push(Vec::new());
            self.y = TOP;
        }
    }

    pub fn space(&mut self, h: f32) {
        self.y += h;
    }

    /// Logo øverst, med en tynn Miami-blå strek under.
    pub fn logo(&mut self, height: f32) {
        let y = self.y;
        self.ops().push(Op::Logo {
            x: MARGIN,
            y,
            h: height,
        });
        self.y += height + 18.0;
    }

    /// Tekst midt på siden.
    pub fn centered(&mut self, text: &str, weight: Weight, size: f32, color: &'static str) {
        for line in wrap(text, weight, size, CONTENT_W) {
            self.ensure(size * 1.4);
            let x = MARGIN + (CONTENT_W - text_width(&line, weight, size)) / 2.0;
            let y = self.y + size;
            self.ops().push(Op::Text {
                x,
                y,
                weight,
                size,
                color,
                text: line,
            });
            self.y += size * 1.4;
        }
    }

    /// QR-kode midt på siden, `side` punkter bred. `dark` er modulene rad for rad, `width` per rad.
    pub fn qr(&mut self, dark: &[bool], width: usize, side: f32) {
        self.ensure(side);
        let (x, y) = (MARGIN + (CONTENT_W - side) / 2.0, self.y);
        self.qr_at(x, y, dark, width, side);
        self.y += side;
    }

    /// QR-kode med øvre venstre hjørne i (x, y), inkludert den hvite kanten.
    fn qr_at(&mut self, x: f32, y: f32, dark: &[bool], width: usize, side: f32) {
        // Fire moduler hvit kant rundt er en del av standarden; siden er hvit fra før.
        let cell = side / (width as f32 + 8.0);
        let x0 = x + 4.0 * cell;
        let y0 = y + 4.0 * cell;
        // Ikonet midt i koden dekker høyst ca. 6 % av flaten; feilrettingsnivå H tåler 30 %.
        let mid = width as f32 / 2.0;
        let clear = (width as f32 * 0.22).max(5.0);
        let in_finder = |cx: usize, cy: usize| {
            let (kant_x, kant_y) = (cx < 7 || cx >= width - 7, cy < 7 || cy >= width - 7);
            kant_x && kant_y && !(cx >= width - 7 && cy >= width - 7)
        };
        let in_clear = |cx: usize, cy: usize| {
            let (dx, dy) = (cx as f32 + 0.5 - mid, cy as f32 + 0.5 - mid);
            dx * dx + dy * dy <= (clear / 2.0) * (clear / 2.0)
        };
        for (i, on) in dark.iter().enumerate() {
            let (cx, cy) = (i % width, i / width);
            if !*on || in_finder(cx, cy) || in_clear(cx, cy) {
                continue;
            }
            // Runde prikker; de dekker så mye at kameraet leser dem like trygt som firkanter.
            self.ops().push(Op::Dot {
                x: x0 + (cx as f32 + 0.5) * cell,
                y: y0 + (cy as f32 + 0.5) * cell,
                r: cell * 0.5,
                color: color::TEXT,
            });
        }
        // Søkemerkene: avrundet ring med en fylt kjerne i aksentfargen.
        for (fx, fy) in [(0usize, 0usize), (width - 7, 0), (0, width - 7)] {
            let (px, py) = (x0 + fx as f32 * cell, y0 + fy as f32 * cell);
            for (off, size, r, c) in [
                (0.0, 7.0, 2.2, color::TEXT),
                (1.0, 5.0, 1.4, color::BG),
                (2.0, 3.0, 1.0, color::LINK),
            ] {
                self.ops().push(Op::RoundRect {
                    x: px + off * cell,
                    y: py + off * cell,
                    w: size * cell,
                    h: size * cell,
                    r: r * cell,
                    color: c,
                });
            }
        }
        // Hvit plate og ikonet i midten.
        let plate = clear * cell;
        let icon = plate * 0.78;
        let (mx, my) = (x0 + mid * cell, y0 + mid * cell);
        self.ops().push(Op::Dot {
            x: mx,
            y: my,
            r: plate / 2.0,
            color: color::BG,
        });
        self.ops().push(Op::Icon {
            x: mx - icon / 2.0,
            y: my - icon / 2.0,
            side: icon,
        });
    }

    /// Etiketter med QR-kode i et rutenett, tre i bredden, med tynne skjærelinjer mellom.
    pub fn labels(&mut self, labels: &[Label]) {
        const COLS: usize = 3;
        const H: f32 = 182.0;
        const QR: f32 = 100.0;
        let w = CONTENT_W / COLS as f32;
        for row in labels.chunks(COLS) {
            self.ensure(H);
            let y = self.y;
            for (i, label) in row.iter().enumerate() {
                let x = MARGIN + i as f32 * w;
                // Ramme som skjærelinje.
                for (rx, ry, rw, rh) in [(x, y, w, 0.5), (x, y + H, w, 0.5), (x, y, 0.5, H), (x + w, y, 0.5, H)] {
                    self.ops().push(Op::Rect {
                        x: rx,
                        y: ry,
                        w: rw,
                        h: rh,
                        color: color::LINE,
                    });
                }
                let one_line = |text: &str, weight: Weight, size: f32| {
                    let lines = wrap(text, weight, size, w - 20.0);
                    let mut line = lines.first().cloned().unwrap_or_default();
                    if lines.len() > 1 {
                        line.push('…');
                    }
                    line
                };
                self.qr_at(x + (w - QR) / 2.0, y + 34.0, &label.dark, label.width, QR);
                for (text, weight, size, color, ty) in [
                    (&label.title, Weight::Bold, 12.0, color::TEXT, y + 18.0),
                    (&label.sub, Weight::Regular, 8.0, color::MUTED, y + 30.0),
                    (&label.code, Weight::Bold, 20.0, color::TEXT, y + 34.0 + QR + 24.0),
                ] {
                    let line = one_line(text, weight, size);
                    let lx = x + (w - text_width(&line, weight, size)) / 2.0;
                    self.ops().push(Op::Text {
                        x: lx,
                        y: ty,
                        weight,
                        size,
                        color,
                        text: line,
                    });
                }
            }
            self.y += H;
        }
    }

    /// Brevhode for bedriften: logoen (eller navnet) øverst til venstre og kontaktinfo til høyre,
    /// med en tynn Miami-blå strek under. SpjelkDrift nevnes bare diskré i bunnteksten.
    pub fn letterhead(&mut self, logo: Option<OrgLogo>, name: &str, info: &[String]) {
        let y0 = self.y;
        let info_w = 190.0;
        let mut left_h = 0.0;
        match logo {
            Some(logo) => {
                let (max_w, max_h) = (CONTENT_W - info_w - 24.0, 48.0);
                let (mut w, mut h) = (max_h * logo.aspect(), max_h);
                if w > max_w {
                    w = max_w;
                    h = max_w / logo.aspect();
                }
                self.ops().push(Op::OrgLogo { x: MARGIN, y: y0, w, h });
                self.org_logo = Some(logo);
                left_h = h;
            }
            None => {
                self.text_at(MARGIN, CONTENT_W - info_w - 24.0, name, Weight::Bold, 18.0, color::TEXT);
                left_h = left_h.max(self.y - y0);
            }
        }
        // Kontaktinfo høyrestilt.
        let mut y = y0;
        for (i, line) in info.iter().enumerate() {
            let (weight, size, col) = if i == 0 {
                (Weight::SemiBold, 9.5, color::TEXT)
            } else {
                (Weight::Regular, 8.5, color::MUTED)
            };
            for l in wrap(line, weight, size, info_w) {
                self.ops().push(Op::Text {
                    x: MARGIN + CONTENT_W - text_width(&l, weight, size),
                    y: y + size,
                    weight,
                    size,
                    color: col,
                    text: l,
                });
                y += size * 1.45;
            }
        }
        self.y = y0 + left_h.max(y - y0) + 14.0;
        let y = self.y;
        if self.blade {
            let (mid, gap) = (MARGIN + CONTENT_W / 2.0, 18.0);
            for x in [MARGIN, mid + gap] {
                self.ops().push(Op::Rect {
                    x,
                    y,
                    w: CONTENT_W / 2.0 - gap,
                    h: 1.5,
                    color: color::ACTION,
                });
            }
            let blade = blade_mark(mid, y + 0.75, 10.0, 0.0, color::ACTION);
            self.ops().push(blade);
        } else {
            self.ops().push(Op::Rect {
                x: MARGIN,
                y,
                w: CONTENT_W,
                h: 1.5,
                color: color::ACTION,
            });
        }
        self.y += 22.0;
    }

    /// Fritekst skrevet av brukeren, f.eks. vilkår. Avsnitt skilles med tom linje. Et avsnitt der
    /// første linje er kort og uten punktum blir en underoverskrift, og linjer som starter med
    /// «- » eller «• » blir punkter.
    pub fn rich_text(&mut self, text: &str) {
        let text = text.replace("\r\n", "\n");
        for block in text.split("\n\n").map(str::trim).filter(|b| !b.is_empty()) {
            let lines: Vec<&str> = block.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
            let mut rest = &lines[..];
            if let [first, tail @ ..] = rest
                && !tail.is_empty()
                && first.chars().count() <= 60
                && !first.ends_with(['.', ':', ','])
                && !is_bullet(first)
            {
                self.ensure(40.0);
                self.text(first, Weight::SemiBold, 10.5, color::TEXT);
                self.space(1.0);
                rest = tail;
            }
            let mut para = String::new();
            let flush = |pdf: &mut Pdf, para: &mut String| {
                if !para.is_empty() {
                    pdf.text(para, Weight::Regular, 10.0, color::TEXT);
                    para.clear();
                }
            };
            for line in rest {
                if is_bullet(line) {
                    flush(self, &mut para);
                    let item = line[line.find(' ').unwrap_or(0)..].trim();
                    // Punktet på samme side og linje som første linje i punktet.
                    self.ensure(14.5);
                    let y = self.y;
                    self.ops().push(Op::Text {
                        x: MARGIN + 1.0,
                        y: y + 10.0,
                        weight: Weight::Regular,
                        size: 10.0,
                        color: color::MUTED,
                        text: "•".into(),
                    });
                    self.text_at(
                        MARGIN + 12.0,
                        CONTENT_W - 12.0,
                        item,
                        Weight::Regular,
                        10.0,
                        color::TEXT,
                    );
                } else {
                    if !para.is_empty() {
                        para.push(' ');
                    }
                    para.push_str(line);
                }
            }
            flush(self, &mut para);
            self.space(7.0);
        }
    }

    /// Tekst med linjebryting på full bredde.
    pub fn text(&mut self, text: &str, weight: Weight, size: f32, color: &'static str) {
        self.text_at(MARGIN, CONTENT_W, text, weight, size, color);
    }

    fn text_at(&mut self, x: f32, width: f32, text: &str, weight: Weight, size: f32, color: &'static str) {
        let lh = size * 1.45;
        for line in wrap(text, weight, size, width) {
            self.ensure(lh);
            let y = self.y + size;
            self.ops().push(Op::Text {
                x,
                y,
                weight,
                size,
                color,
                text: line,
            });
            self.y += lh;
        }
    }

    /// Overskrift med Miami-blå strek over, slik som i personvern-PDF-ene.
    /// Overskrift for en del. Får plass til overskriften og de første linjene under, så den ikke blir
    /// stående alene nederst på siden.
    /// Bilder (JPEG eller PNG) to og to i bredden. Filer som ikke kan leses hoppes over.
    pub fn photos(&mut self, files: &[(String, Vec<u8>)]) {
        self.photo_grid(files, 2, &[]);
    }

    /// Små bilder, fire i bredden, f.eks. under hvert avvik.
    pub fn thumbnails(&mut self, files: &[(String, Vec<u8>)]) {
        self.photo_grid(files, 4, &[]);
    }

    /// Bilder to og to i bredden, med en kort tekst under hvert.
    pub fn captioned_photos(&mut self, files: &[(String, Vec<u8>)], captions: &[String]) -> Vec<Option<Spot>> {
        self.photo_grid(files, 2, captions)
    }

    /// Gir plassen til hver fil, eller None for dem som ikke kan leses.
    fn photo_grid(&mut self, files: &[(String, Vec<u8>)], cols: usize, captions: &[String]) -> Vec<Option<Spot>> {
        let mut spots = vec![None; files.len()];
        let gap = 10.0;
        let w = (CONTENT_W - gap * (cols as f32 - 1.0)) / cols as f32;
        let caption_h = if captions.is_empty() { 0.0 } else { 14.0 };
        let images: Vec<(usize, Image, Option<&String>)> = files
            .iter()
            .enumerate()
            .filter_map(|(i, (ct, data))| {
                let img = match ct.as_str() {
                    "image/jpeg" => Image::from_jpeg(data.clone().into(), true).ok(),
                    "image/png" => Image::from_png(data.clone().into(), true).ok(),
                    _ => None,
                }?;
                Some((i, img, captions.get(i)))
            })
            .collect();
        for pair in images.chunks(cols) {
            let h = pair
                .iter()
                .map(|(_, img, _)| {
                    let (iw, ih) = img.size();
                    (w * ih as f32 / iw.max(1) as f32).min(if cols > 2 { w * 0.9 } else { w * 1.4 })
                })
                .fold(0.0_f32, f32::max);
            self.ensure(h + caption_h + gap);
            let y = self.y;
            let page = self.pages.len();
            for (i, (file, img, caption)) in pair.iter().enumerate() {
                let (iw, ih) = img.size();
                // Behold forholdet mellom bredde og høyde innenfor boksen.
                let scale = (w / iw.max(1) as f32).min(h / ih.max(1) as f32);
                let (dw, dh) = (iw as f32 * scale, ih as f32 * scale);
                let x = MARGIN + i as f32 * (w + gap);
                spots[*file] = Some(Spot {
                    page,
                    x: x / PAGE_W,
                    y: y / PAGE_H,
                    w: dw / PAGE_W,
                    h: dh / PAGE_H,
                });
                self.ops().push(Op::Image {
                    x,
                    y,
                    w: dw,
                    h: dh,
                    img: img.clone(),
                });
                if let Some(text) = caption {
                    self.ops().push(Op::Text {
                        x,
                        y: y + dh + 11.0,
                        weight: Weight::Regular,
                        size: 9.0,
                        color: color::MUTED,
                        text: text.to_string(),
                    });
                }
            }
            self.y += h + caption_h + gap;
        }
        spots
    }

    /// Felles mal: alle dokumenter har Miami-blå stripe øverst, SpjelkDrift-logoen øverst til høyre og
    /// bunntekst med sidetall. Den profilerte malen er standard (`branded` er bare igjen for lesbarhetens skyld).
    pub fn branded(&mut self) {
        self.branded = true;
    }

    /// Profilen med skjæret: bedriften står alene øverst, skjæret fra logoen står i streken under, og
    /// SpjelkDrift-logoen står i bunnteksten. Må kalles før `letterhead`.
    pub fn blade(&mut self) {
        self.branded = false;
        self.blade = true;
    }

    /// Uten stripe og logo, for etiketter og andre ark som skal skjæres eller limes.
    pub fn plain(&mut self) {
        self.branded = false;
    }

    /// Felles tittelblokk: liten merkelapp over (f.eks. «KONTROLLRAPPORT»), stor tittel og en dempet linje under.
    pub fn title_block(&mut self, kicker: Option<&str>, title: &str, sub: Option<&str>) {
        if let Some(k) = kicker {
            self.text(&k.to_uppercase(), Weight::SemiBold, 8.5, color::LINK);
            self.space(4.0);
        }
        self.text(title, Weight::Bold, 22.0, color::TEXT);
        if let Some(sub) = sub {
            self.space(2.0);
            self.text(sub, Weight::Regular, 11.0, color::MUTED);
        }
        self.space(6.0);
    }

    /// Statusfelt over hele bredden: en tydelig overskrift og teksten under, med en kraftig strek til venstre.
    pub fn banner(&mut self, headline: &str, sub: &str, fg: &'static str, bg: &'static str) {
        let lines = wrap(sub, Weight::Regular, 9.5, CONTENT_W - 32.0);
        let h = 58.0 + 13.0 * (lines.len().max(1) - 1) as f32;
        self.ensure(h + 8.0);
        let y = self.y;
        self.ops().push(Op::Rect {
            x: MARGIN,
            y,
            w: CONTENT_W,
            h,
            color: bg,
        });
        self.ops().push(Op::Rect {
            x: MARGIN,
            y,
            w: 5.0,
            h,
            color: fg,
        });
        self.ops().push(Op::Text {
            x: MARGIN + 20.0,
            y: y + 27.0,
            weight: Weight::Bold,
            size: 17.0,
            color: fg,
            text: headline.to_string(),
        });
        for (i, line) in lines.into_iter().enumerate() {
            self.ops().push(Op::Text {
                x: MARGIN + 20.0,
                y: y + 44.0 + 13.0 * i as f32,
                weight: Weight::Regular,
                size: 9.5,
                color: color::TEXT,
                text: line,
            });
        }
        self.y += h + 10.0;
    }

    /// Nøkkeltall i like store bokser på én rad: stort tall og en kort tekst under. Hver boks har egen
    /// tallfarge og bakgrunn.
    pub fn figures(&mut self, items: &[(String, String, &'static str, &'static str)]) {
        if items.is_empty() {
            return;
        }
        let gap = 8.0;
        let h = 64.0;
        let w = (CONTENT_W - gap * (items.len() as f32 - 1.0)) / items.len() as f32;
        let size = figure_size(items.iter().map(|i| i.0.as_str()), w - 24.0);
        self.ensure(h + 6.0);
        let y = self.y;
        for (i, (value, label, value_color, bg)) in items.iter().enumerate() {
            let x = MARGIN + i as f32 * (w + gap);
            self.ops().push(Op::Rect { x, y, w, h, color: bg });
            self.ops().push(Op::Text {
                x: x + 12.0,
                y: y + 32.0,
                weight: Weight::Bold,
                size,
                color: value_color,
                text: value.clone(),
            });
            self.ops().push(Op::Text {
                x: x + 12.0,
                y: y + 51.0,
                weight: Weight::Regular,
                size: 8.5,
                color: color::MUTED,
                text: label.clone(),
            });
        }
        self.y += h + 8.0;
    }

    /// Tegning av en etasje (JPEG eller PNG) over hele bredden, med prikker for enhetene. Lar tegningen
    /// være hvis den ikke kan leses.
    pub fn plan(&mut self, content_type: &str, data: &[u8], dots: &[PlanDot]) {
        let img = match content_type {
            "image/jpeg" => Image::from_jpeg(data.to_vec().into(), true).ok(),
            "image/png" => Image::from_png(data.to_vec().into(), true).ok(),
            _ => None,
        };
        let Some(img) = img else { return };
        let (iw, ih) = img.size();
        let (iw, ih) = (iw.max(1) as f32, ih.max(1) as f32);
        let scale = (CONTENT_W / iw).min(420.0 / ih);
        let (w, h) = (iw * scale, ih * scale);
        self.ensure(h + 8.0);
        let (x0, y0) = (MARGIN + (CONTENT_W - w) / 2.0, self.y);
        self.ops().push(Op::Image {
            x: x0,
            y: y0,
            w,
            h,
            img,
        });
        for d in dots {
            if !(0.0..=1.0).contains(&d.fx) || !(0.0..=1.0).contains(&d.fy) {
                continue;
            }
            let (x, y) = (x0 + d.fx * w, y0 + d.fy * h);
            self.ops().push(Op::Dot {
                x,
                y,
                r: 4.5,
                color: d.color,
            });
            if d.hollow {
                self.ops().push(Op::Dot {
                    x,
                    y,
                    r: 2.8,
                    color: color::BG,
                });
            }
            if let Some(l) = &d.label {
                self.ops().push(Op::Text {
                    x: x + 6.5,
                    y: y + 3.0,
                    weight: Weight::SemiBold,
                    size: 7.0,
                    color: d.color,
                    text: l.clone(),
                });
            }
        }
        self.y += h + 8.0;
    }

    /// Kart i full bredde med spor, hull, merker og målestokk.
    pub fn map(&mut self, h: f32, map: &MapDrawing) {
        self.ensure(h + 8.0);
        let (x0, y0, w) = (MARGIN, self.y, CONTENT_W);
        let place = |lines: &[Vec<(f32, f32)>]| -> Vec<Vec<(f32, f32)>> {
            lines
                .iter()
                .map(|l| l.iter().map(|(x, y)| (x0 + x * w, y0 + y * h)).collect())
                .collect()
        };
        let mut ops = vec![Op::Rect {
            x: x0,
            y: y0,
            w,
            h,
            color: color::SURFACE,
        }];
        let tiles: Option<Vec<Op>> = map
            .tiles
            .iter()
            .map(|([tx, ty, tw, th], png)| {
                Some(Op::Image {
                    x: x0 + tx * w,
                    y: y0 + ty * h,
                    // Litt overlapp, ellers viser PDF-lesere tynne striper mellom flisene.
                    w: tw * w + 0.3,
                    h: th * h + 0.3,
                    img: Image::from_png(png.clone().into(), true).ok()?,
                })
            })
            .collect();
        let has_tiles = tiles.as_ref().is_some_and(|t| !t.is_empty());
        ops.extend(tiles.unwrap_or_default());
        // Kartet dempes, så sporet er det man ser først.
        ops.push(Op::Lines {
            lines: vec![vec![(x0, y0 + h / 2.0), (x0 + w, y0 + h / 2.0)]],
            width: h,
            color: color::BG,
            opacity: 0.45,
            dashed: false,
        });
        let line = |lines: Vec<Vec<(f32, f32)>>, width, color, opacity, dashed| Op::Lines {
            lines,
            width,
            color,
            opacity,
            dashed,
        };
        let track = place(&map.track);
        if let Some(band) = map.band {
            ops.push(line(track.clone(), (band * w).max(4.0), color::ACTION, 0.25, false));
        }
        ops.push(line(place(&map.gaps), 1.4, color::CRIT, 1.0, true));
        for p in track.iter().filter(|l| l.len() == 1).map(|l| l[0]) {
            ops.push(Op::Dot {
                x: p.0,
                y: p.1,
                r: 2.2,
                color: color::LINK,
            });
        }
        ops.push(line(track, 1.6, color::LINK, 1.0, false));
        // Øverst, ellers forsvinner en vei under sporet som følger den.
        ops.push(line(place(&map.outlines), 1.0, color::TEXT, 1.0, false));
        for (fx, fy, label) in &map.markers {
            let (x, y) = (x0 + fx * w, y0 + fy * h);
            let r = if label.is_empty() { 4.0 } else { 7.0 };
            for (r, color) in [(r + 1.2, color::BG), (r, color::TEXT)] {
                ops.push(Op::Dot { x, y, r, color });
            }
            ops.push(Op::Text {
                x: x - text_width(label, Weight::Bold, 7.5) / 2.0,
                y: y + 2.7,
                weight: Weight::Bold,
                size: 7.5,
                color: color::BG,
                text: label.clone(),
            });
        }
        if let Some((from, to)) = map.blade {
            let (x, y) = (x0 + to.0 * w, y0 + to.1 * h);
            let angle = ((to.0 - from.0) * w).atan2((from.1 - to.1) * h);
            for (r, color) in [(9.0, color::BG), (7.8, color::ACTION)] {
                ops.push(Op::Dot { x, y, r, color });
            }
            ops.push(blade_mark(x, y, 4.2, angle, color::ON_ACTION));
        }
        // Målestokk: en rund lengde på høyst 90 punkter.
        let max_m = 90.0 * map.width_m / w;
        let ten = 10f32.powf(max_m.max(1.0).log10().floor());
        let m = [5.0, 2.0, 1.0]
            .map(|f| f * ten)
            .into_iter()
            .find(|m| *m <= max_m)
            .unwrap_or(ten);
        let bar = m * w / map.width_m;
        let label = if m >= 1000.0 {
            format!("{} km", m / 1000.0)
        } else {
            format!("{m} m")
        };
        let (bx, by) = (x0 + 8.0, y0 + h - 20.0);
        ops.push(Op::Rect {
            x: bx - 4.0,
            y: by - 2.0,
            w: bar.max(text_width(&label, Weight::Regular, 7.0)) + 8.0,
            h: 18.0,
            color: color::BG,
        });
        ops.push(Op::Text {
            x: bx,
            y: by + 6.5,
            weight: Weight::Regular,
            size: 7.0,
            color: color::TEXT,
            text: label,
        });
        ops.push(Op::Rect {
            x: bx,
            y: by + 10.0,
            w: bar,
            h: 1.5,
            color: color::TEXT,
        });
        if has_tiles {
            let cw = text_width(map.credit, Weight::Regular, 7.0);
            ops.push(Op::Rect {
                x: x0 + w - cw - 8.0,
                y: y0 + h - 12.0,
                w: cw + 8.0,
                h: 12.0,
                color: color::BG,
            });
            ops.push(Op::Text {
                x: x0 + w - cw - 4.0,
                y: y0 + h - 3.5,
                weight: Weight::Regular,
                size: 7.0,
                color: color::MUTED,
                text: map.credit.into(),
            });
        }
        self.ops().push(Op::Clip {
            x: x0,
            y: y0,
            w,
            h,
            ops,
        });
        self.y += h + 8.0;
    }

    /// Neste innhold begynner på en ny side.
    pub fn page_break(&mut self) {
        if !self.ops().is_empty() {
            self.pages.push(Vec::new());
            self.y = TOP;
        }
    }

    pub fn heading(&mut self, text: &str) {
        self.ensure(100.0);
        self.space(10.0);
        let y = self.y;
        self.ops().push(Op::Rect {
            x: MARGIN,
            y,
            w: CONTENT_W,
            h: 1.5,
            color: color::ACTION,
        });
        self.space(8.0);
        self.text(text, Weight::Bold, 13.0, color::TEXT);
        self.space(4.0);
    }

    /// Nøkkel/verdi-par i to kolonner, f.eks. «Kunde: Coop Lia».
    pub fn facts(&mut self, rows: &[(&str, String)]) {
        let key_w = 130.0;
        for (k, v) in rows {
            let lines = wrap(v, Weight::Regular, 10.0, CONTENT_W - key_w).len().max(1);
            self.ensure(lines as f32 * 14.5 + 2.0);
            let y0 = self.y;
            self.text_at(MARGIN, key_w - 8.0, k, Weight::SemiBold, 9.0, color::MUTED);
            let after_key = self.y;
            self.y = y0;
            self.text_at(MARGIN + key_w, CONTENT_W - key_w, v, Weight::Regular, 10.0, color::TEXT);
            self.y = self.y.max(after_key) + 2.0;
        }
    }

    /// Enkel tabell med grå overskriftsrad og tynne skillelinjer.
    pub fn table(&mut self, columns: &[Column], rows: &[Vec<String>]) {
        let pad = 6.0;
        let draw_header = |pdf: &mut Pdf| {
            pdf.ensure(24.0);
            let y = pdf.y;
            pdf.ops().push(Op::Rect {
                x: MARGIN,
                y,
                w: CONTENT_W,
                h: 20.0,
                color: color::SURFACE,
            });
            let mut x = MARGIN;
            for c in columns {
                let tx = if c.right {
                    x + c.width - pad - text_width(c.title, Weight::SemiBold, 8.5)
                } else {
                    x + pad
                };
                pdf.ops().push(Op::Text {
                    x: tx,
                    y: y + 13.5,
                    weight: Weight::SemiBold,
                    size: 8.5,
                    color: color::MUTED,
                    text: c.title.to_string(),
                });
                x += c.width;
            }
            pdf.y += 20.0;
        };
        draw_header(self);
        for row in rows {
            let wrapped: Vec<Vec<String>> = columns
                .iter()
                .zip(row)
                .map(|(c, cell)| wrap(cell, Weight::Regular, 9.5, c.width - 2.0 * pad))
                .collect();
            let n = wrapped.iter().map(Vec::len).max().unwrap_or(1).max(1);
            let h = n as f32 * 13.5 + 10.0;
            if self.y + h > BOTTOM {
                self.ensure(h + 24.0);
                draw_header(self);
            }
            let y = self.y;
            let mut x = MARGIN;
            for (c, lines) in columns.iter().zip(&wrapped) {
                for (i, line) in lines.iter().enumerate() {
                    let tx = if c.right {
                        x + c.width - pad - text_width(line, Weight::Regular, 9.5)
                    } else {
                        x + pad
                    };
                    self.ops().push(Op::Text {
                        x: tx,
                        y: y + 5.0 + 9.5 + i as f32 * 13.5,
                        weight: Weight::Regular,
                        size: 9.5,
                        color: color::TEXT,
                        text: line.clone(),
                    });
                }
                x += c.width;
            }
            self.y += h;
            let y = self.y;
            self.ops().push(Op::Rect {
                x: MARGIN,
                y: y - 0.75,
                w: CONTENT_W,
                h: 0.75,
                color: color::LINE,
            });
        }
        self.space(6.0);
    }

    /// Felt for underskrift: to bokser side om side med strek for dato og signatur.
    pub fn signatures(&mut self, left: &str, right: &str) {
        self.ensure(110.0);
        let w = (CONTENT_W - 24.0) / 2.0;
        let y0 = self.y;
        for (i, who) in [left, right].into_iter().enumerate() {
            let x = MARGIN + i as f32 * (w + 24.0);
            self.y = y0;
            self.text_at(x, w, who, Weight::SemiBold, 10.0, color::TEXT);
            self.space(34.0);
            let y = self.y;
            self.ops().push(Op::Rect {
                x,
                y,
                w,
                h: 0.75,
                color: color::TEXT,
            });
            self.ops().push(Op::Text {
                x,
                y: y + 11.0,
                weight: Weight::Regular,
                size: 8.0,
                color: color::MUTED,
                text: "Sted og dato".into(),
            });
            self.space(40.0);
            let y = self.y;
            self.ops().push(Op::Rect {
                x,
                y,
                w,
                h: 0.75,
                color: color::TEXT,
            });
            self.ops().push(Op::Text {
                x,
                y: y + 11.0,
                weight: Weight::Regular,
                size: 8.0,
                color: color::MUTED,
                text: "Signatur".into(),
            });
        }
        self.y = self.y.max(y0) + 20.0;
    }

    /// Lager PDF-filen.
    pub fn render(self) -> anyhow::Result<Vec<u8>> {
        self.render_after(None)
    }

    /// Lager PDF-filen med sidene i `before` først, f.eks. en avtale som er signert, med
    /// signeringsbeviset fra dette dokumentet til slutt.
    pub fn render_after(self, before: Option<&[u8]>) -> anyhow::Result<Vec<u8>> {
        let fonts = [Weight::Regular, Weight::SemiBold, Weight::Bold]
            .map(|w| Font::new(w.data().into(), 0).expect("Inter kan leses"));
        let logo = usvg::Tree::from_str(LOGO, &usvg::Options::default())?;
        let icon = usvg::Tree::from_str(ICON, &usvg::Options::default())?;
        let mut doc = match before {
            None => Document::new(),
            Some(_) => Document::new_with(SerializeSettings {
                // PDF 2.0, så vi kan ta inn PDF-er av alle versjoner.
                configuration: ConfigurationBuilder::new()
                    .with_version(PdfVersion::Pdf20)
                    .finish()
                    .map_err(|e| anyhow::anyhow!("PDF-oppsett: {e:?}"))?,
                ..SerializeSettings::default()
            }),
        };
        if let Some(before) = before {
            let parsed =
                krilla::pdf::Pdf::new(before.to_vec()).map_err(|e| anyhow::anyhow!("kunne ikke lese PDF-en: {e:?}"))?;
            let count = parsed.pages().len();
            let embedded = PdfDocument::new(Arc::new(parsed));
            doc.embed_pdf_pages(&embedded, &(0..count).collect::<Vec<_>>());
        }
        doc.set_metadata(
            Metadata::new()
                .title(self.title.clone())
                .creator("SpjelkDrift".into())
                .language("nb-NO".into()),
        );
        let total = self.pages.len();
        for (i, ops) in self.pages.into_iter().enumerate() {
            let settings = PageSettings::from_wh(PAGE_W, PAGE_H).ok_or_else(|| anyhow::anyhow!("sidestørrelse"))?;
            let mut page = doc.start_page_with(settings);
            let mut s = page.surface();
            if self.branded {
                let h = 20.0;
                let w = h * LOGO_SIZE.0 / LOGO_SIZE.1;
                for op in [
                    Op::Rect {
                        x: 0.0,
                        y: 0.0,
                        w: PAGE_W,
                        h: 8.0,
                        color: color::ACTION,
                    },
                    Op::Logo {
                        x: MARGIN + CONTENT_W - w,
                        y: 24.0,
                        h,
                    },
                ] {
                    draw(&mut s, &fonts, &logo, &icon, None, &op);
                }
            }
            for op in &ops {
                draw(&mut s, &fonts, &logo, &icon, self.org_logo.as_ref(), op);
            }
            let page_no = format!("Side {} av {}", i + 1, total);
            let mut footer = self.footer.clone();
            if self.blade
                && let Some((before, after)) = self.footer.split_once("SpjelkDrift")
            {
                // Logoen står der navnet ellers står i bunnteksten.
                let h = 15.0;
                let x = MARGIN + text_width(before, Weight::Regular, 8.0) + 3.0;
                let w = h * LOGO_SIZE.0 / LOGO_SIZE.1;
                let y = PAGE_H - 36.0;
                draw(&mut s, &fonts, &logo, &icon, None, &Op::Logo { x, y: y - 10.5, h });
                let text = after.trim_start().to_string();
                let after = Op::Text {
                    x: x + w + 5.0,
                    y,
                    weight: Weight::Regular,
                    size: 8.0,
                    color: color::MUTED,
                    text,
                };
                draw(&mut s, &fonts, &logo, &icon, None, &after);
                footer = before.to_string();
            }
            for op in [
                Op::Text {
                    x: MARGIN,
                    y: PAGE_H - 36.0,
                    weight: Weight::Regular,
                    size: 8.0,
                    color: color::MUTED,
                    text: footer,
                },
                Op::Text {
                    x: PAGE_W - MARGIN - text_width(&page_no, Weight::Regular, 8.0),
                    y: PAGE_H - 36.0,
                    weight: Weight::Regular,
                    size: 8.0,
                    color: color::MUTED,
                    text: page_no,
                },
            ] {
                draw(&mut s, &fonts, &logo, &icon, None, &op);
            }
            s.finish();
            page.finish();
        }
        doc.finish().map_err(|e| anyhow::anyhow!("kunne ikke lage PDF: {e:?}"))
    }
}

/// Størrelsen på nøkkeltallene: 24 punkt, eller så mye mindre at det lengste får plass i boksen. Lik for hele raden.
fn figure_size<'a>(values: impl Iterator<Item = &'a str>, width: f32) -> f32 {
    let widest = values
        .map(|v| text_width(v, Weight::Bold, 24.0))
        .fold(0.0_f32, f32::max);
    if widest > width { 24.0 * width / widest } else { 24.0 }
}

/// Skjæret fra logoen, `half` punkter til hver side og dreid `angle` radianer med klokka fra rett opp.
fn blade_mark(x: f32, y: f32, half: f32, angle: f32, color: &'static str) -> Op {
    let (sin, cos) = angle.sin_cos();
    let line = [(-1.0, 0.43), (0.0, -0.43), (1.0, 0.43)]
        .map(|(dx, dy)| (dx * half, dy * half))
        .map(|(dx, dy)| (x + dx * cos - dy * sin, y + dx * sin + dy * cos));
    Op::Lines {
        lines: vec![line.to_vec()],
        width: half * 0.42,
        color,
        opacity: 1.0,
        dashed: false,
    }
}

fn draw(
    s: &mut Surface<'_>,
    fonts: &[Font; 3],
    logo: &usvg::Tree,
    icon: &usvg::Tree,
    org_logo: Option<&OrgLogo>,
    op: &Op,
) {
    match op {
        Op::Text {
            x,
            y,
            weight,
            size,
            color,
            text,
        } => {
            s.set_fill(Some(fill(color)));
            s.draw_text(
                Point::from_xy(*x, *y),
                fonts[*weight as usize].clone(),
                *size,
                text,
                false,
                TextDirection::Auto,
            );
        }
        Op::Rect { x, y, w, h, color } => {
            let mut pb = PathBuilder::new();
            if let Some(r) = Rect::from_xywh(*x, *y, *w, *h) {
                pb.push_rect(r);
            }
            if let Some(path) = pb.finish() {
                s.set_fill(Some(fill(color)));
                s.draw_path(&path);
            }
        }
        Op::Logo { x, y, h } => {
            let size = logo.size();
            let w = h * size.width() / size.height();
            if let Some(sz) = Size::from_wh(w, *h) {
                s.push_transform(&krilla::geom::Transform::from_translate(*x, *y));
                s.draw_svg(logo, sz, SvgSettings::default());
                s.pop();
            }
        }
        Op::Icon { x, y, side } => {
            if let Some(sz) = Size::from_wh(*side, *side) {
                s.push_transform(&krilla::geom::Transform::from_translate(*x, *y));
                s.draw_svg(icon, sz, SvgSettings::default());
                s.pop();
            }
        }
        Op::RoundRect { x, y, w, h, r, color } => {
            let (x, y, w, h) = (*x, *y, *w, *h);
            let r = r.min(w / 2.0).min(h / 2.0);
            let k = 0.552_284_8 * r;
            let mut pb = PathBuilder::new();
            pb.move_to(x + r, y);
            pb.line_to(x + w - r, y);
            pb.cubic_to(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
            pb.line_to(x + w, y + h - r);
            pb.cubic_to(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
            pb.line_to(x + r, y + h);
            pb.cubic_to(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
            pb.line_to(x, y + r);
            pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
            pb.close();
            if let Some(path) = pb.finish() {
                s.set_fill(Some(fill(color)));
                s.draw_path(&path);
            }
        }
        Op::OrgLogo { x, y, w, h } => {
            let Some(sz) = Size::from_wh(*w, *h) else { return };
            s.push_transform(&krilla::geom::Transform::from_translate(*x, *y));
            match org_logo {
                Some(OrgLogo::Raster(img)) => s.draw_image(img.clone(), sz),
                Some(OrgLogo::Svg(tree)) => {
                    s.draw_svg(tree, sz, SvgSettings::default());
                }
                None => {}
            }
            s.pop();
        }
        Op::Dot { x, y, r, color } => {
            let mut pb = PathBuilder::new();
            // Sirkel av fire Bézier-kurver.
            let (x, y, r) = (*x, *y, *r);
            let k = 0.552_284_8 * r;
            pb.move_to(x + r, y);
            pb.cubic_to(x + r, y + k, x + k, y + r, x, y + r);
            pb.cubic_to(x - k, y + r, x - r, y + k, x - r, y);
            pb.cubic_to(x - r, y - k, x - k, y - r, x, y - r);
            pb.cubic_to(x + k, y - r, x + r, y - k, x + r, y);
            pb.close();
            if let Some(path) = pb.finish() {
                s.set_fill(Some(fill(color)));
                s.draw_path(&path);
            }
        }
        Op::Image { x, y, w, h, img } => {
            let Some(sz) = Size::from_wh(*w, *h) else { return };
            s.push_transform(&krilla::geom::Transform::from_translate(*x, *y));
            s.draw_image(img.clone(), sz);
            s.pop();
        }
        Op::Lines {
            lines,
            width,
            color,
            opacity,
            dashed,
        } => {
            let mut pb = PathBuilder::new();
            for l in lines {
                for (i, (x, y)) in l.iter().enumerate() {
                    if i == 0 {
                        pb.move_to(*x, *y);
                        // Ett punkt alene blir en prikk, fordi strekendene er runde.
                        if l.len() == 1 {
                            pb.line_to(*x + 0.01, *y);
                        }
                    } else {
                        pb.line_to(*x, *y);
                    }
                }
            }
            if let Some(path) = pb.finish() {
                s.set_fill(None);
                s.set_stroke(Some(Stroke {
                    paint: rgb(color).into(),
                    width: *width,
                    miter_limit: 4.0,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    opacity: NormalizedF32::new(*opacity).unwrap_or(NormalizedF32::ONE),
                    dash: dashed.then(|| StrokeDash {
                        array: vec![3.0, 4.0],
                        offset: 0.0,
                    }),
                }));
                s.draw_path(&path);
                s.set_stroke(None);
            }
        }
        Op::Clip { x, y, w, h, ops } => {
            let mut pb = PathBuilder::new();
            if let Some(r) = Rect::from_xywh(*x, *y, *w, *h) {
                pb.push_rect(r);
            }
            let Some(path) = pb.finish() else { return };
            s.push_clip_path(&path, &FillRule::NonZero);
            for op in ops {
                draw(s, fonts, logo, icon, org_logo, op);
            }
            s.pop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runde_qr_etiketter_lages() {
        let code = qrcode::QrCode::with_error_correction_level(
            b"https://app.spjelkdrift.no/o/q83Zt1xRSXeTcA6uF0zLqw",
            qrcode::EcLevel::M,
        )
        .unwrap();
        let width = code.width();
        let dark = code.to_colors().into_iter().map(|c| c == qrcode::Color::Dark).collect();
        let mut pdf = Pdf::new("Etiketter", "test");
        pdf.labels(&[Label {
            dark,
            width,
            title: "Brannslange".into(),
            sub: "Slange 1 · Rådhuset · 2. etg".into(),
            code: "BS201".into(),
        }]);
        let bytes = pdf.render().unwrap();
        assert!(bytes.starts_with(b"%PDF"));
        if let Ok(sti) = std::env::var("QR_TESTFIL") {
            std::fs::write(sti, bytes).unwrap();
        }
    }

    #[test]
    fn fargene_er_like_designtokens() {
        let tokens: serde_json::Value = serde_json::from_str(include_str!("../../packages/theme/tokens.json")).unwrap();
        let light = &tokens["color"]["light"];
        for (key, value) in [
            ("text", color::TEXT),
            ("muted", color::MUTED),
            ("line", color::LINE),
            ("action", color::ACTION),
            ("onAction", color::ON_ACTION),
            ("surface", color::SURFACE),
            ("link", color::LINK),
            ("ok", color::OK),
            ("crit", color::CRIT),
            ("bg", color::BG),
            ("okBg", color::OK_BG),
            ("critBg", color::CRIT_BG),
            ("accentBg", color::ACCENT_BG),
        ] {
            assert_eq!(light[key].as_str().unwrap().to_uppercase(), value, "{key}");
        }
    }

    #[test]
    fn bilder_i_rutenett() {
        // 2 x 1 piksler PNG.
        const PNG: &[u8] = &[
            0x89, 0x50, 0x4e, 0x47, 0xd, 0xa, 0x1a, 0xa, 0x0, 0x0, 0x0, 0xd, 0x49, 0x48, 0x44, 0x52, 0x0, 0x0, 0x0,
            0x2, 0x0, 0x0, 0x0, 0x1, 0x8, 0x2, 0x0, 0x0, 0x0, 0x7b, 0x40, 0xe8, 0xdd, 0x0, 0x0, 0x0, 0xd, 0x49, 0x44,
            0x41, 0x54, 0x78, 0x9c, 0x63, 0xe0, 0x5a, 0x74, 0x1, 0x88, 0x0, 0x8, 0xdf, 0x2, 0xf9, 0x1b, 0xc5, 0x68,
            0x9d, 0x0, 0x0, 0x0, 0x0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
        ];
        let mut pdf = Pdf::new("Bilder", "Laget i SpjelkDrift");
        let files: Vec<(String, Vec<u8>)> = (0..5)
            .map(|_| ("image/png".to_string(), PNG.to_vec()))
            .chain([("image/heic".to_string(), vec![1, 2, 3])])
            .collect();
        pdf.photos(&files);
        let bilder = pdf
            .pages
            .iter()
            .flatten()
            .filter(|op| matches!(op, Op::Image { .. }))
            .count();
        assert_eq!(bilder, 5, "HEIC hoppes over");
        let bytes = pdf.render().unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
    }

    #[test]
    fn store_belop_far_plass_i_boksen() {
        let w = 140.0;
        assert_eq!(figure_size(["10", "14"].into_iter(), w), 24.0);
        let size = figure_size(["1 029 360,00 kr", "10"].into_iter(), w);
        assert!(text_width("1 029 360,00 kr", Weight::Bold, size) <= w + 0.1);
    }

    #[test]
    fn linjebryting() {
        let lines = wrap(
            "Brøyting av parkeringsplass og innkjørsel hele sesongen",
            Weight::Regular,
            10.0,
            120.0,
        );
        assert!(lines.len() > 1);
        assert!(lines.iter().all(|l| text_width(l, Weight::Regular, 10.0) <= 120.0));
        assert_eq!(wrap("a\nb", Weight::Regular, 10.0, 500.0), vec!["a", "b"]);
    }

    #[test]
    fn lager_gyldig_pdf_med_flere_sider() {
        let mut pdf = Pdf::new("Test", "Laget i SpjelkDrift");
        pdf.logo(28.0);
        pdf.text("Prisavtale æøå ÆØÅ", Weight::Bold, 22.0, color::TEXT);
        for i in 0..80 {
            pdf.text(&format!("Linje {i}"), Weight::Regular, 10.0, color::TEXT);
        }
        pdf.signatures("Leverandør", "Kunde");
        let bytes = pdf.render().unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(
            String::from_utf8_lossy(&bytes).contains("/Count 2"),
            "80 linjer skal gi to sider"
        );
    }
}
