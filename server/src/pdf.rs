//! Enkle PDF-dokumenter i SpjelkDrift-design (A4, Inter, Miami-blå), laget på serveren uten
//! eksterne tjenester. Brukes til avtaler, og senere rapporter.
//!
//! Oppsettet er bevisst enkelt: tekst flyter nedover siden med linjebryting, og en ny side
//! startes når det ikke er plass. Sidetall og bunntekst legges på til slutt.

use std::sync::LazyLock;

use krilla::{
    Document,
    color::rgb,
    geom::{PathBuilder, Point, Rect, Size},
    metadata::Metadata,
    num::NormalizedF32,
    page::PageSettings,
    paint::{Fill, FillRule},
    surface::Surface,
    text::{Font, TextDirection},
};
use krilla_svg::{SurfaceExt, SvgSettings};

static REGULAR: &[u8] = include_bytes!("../assets/fonts/Inter-Regular.otf");
static SEMIBOLD: &[u8] = include_bytes!("../assets/fonts/Inter-SemiBold.otf");
static BOLD: &[u8] = include_bytes!("../assets/fonts/Inter-Bold.otf");
static LOGO: &str = include_str!("../assets/spjelkdrift-logo-lys.svg");

/// Farger fra `packages/theme/tokens.json` (lyst tema). En test sjekker at de er like.
pub mod color {
    pub const TEXT: &str = "#0D1B22";
    pub const MUTED: &str = "#4B5B64";
    pub const LINE: &str = "#D6DEE3";
    pub const ACTION: &str = "#0AA2D0";
    pub const BG: &str = "#F1F4F6";
    pub const LINK: &str = "#006E8F";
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
}

/// En kolonne i en tabell.
pub struct Column {
    pub title: &'static str,
    pub width: f32,
    pub right: bool,
}

/// Dokumentet som bygges opp. Koordinater i punkter fra øvre venstre hjørne.
pub struct Pdf {
    title: String,
    footer: String,
    pages: Vec<Vec<Op>>,
    y: f32,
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
        }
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
    pub fn heading(&mut self, text: &str) {
        self.ensure(60.0);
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
                color: color::BG,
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
        let fonts = [Weight::Regular, Weight::SemiBold, Weight::Bold]
            .map(|w| Font::new(w.data().into(), 0).expect("Inter kan leses"));
        let logo = usvg::Tree::from_str(LOGO, &usvg::Options::default())?;
        let mut doc = Document::new();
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
            for op in &ops {
                draw(&mut s, &fonts, &logo, op);
            }
            let page_no = format!("Side {} av {}", i + 1, total);
            for op in [
                Op::Text {
                    x: MARGIN,
                    y: PAGE_H - 36.0,
                    weight: Weight::Regular,
                    size: 8.0,
                    color: color::MUTED,
                    text: self.footer.clone(),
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
                draw(&mut s, &fonts, &logo, &op);
            }
            s.finish();
            page.finish();
        }
        doc.finish().map_err(|e| anyhow::anyhow!("kunne ikke lage PDF: {e:?}"))
    }
}

fn draw(s: &mut Surface<'_>, fonts: &[Font; 3], logo: &usvg::Tree, op: &Op) {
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fargene_er_like_designtokens() {
        let tokens: serde_json::Value = serde_json::from_str(include_str!("../../packages/theme/tokens.json")).unwrap();
        let light = &tokens["color"]["light"];
        for (key, value) in [
            ("text", color::TEXT),
            ("muted", color::MUTED),
            ("line", color::LINE),
            ("action", color::ACTION),
            ("bg", color::BG),
            ("link", color::LINK),
        ] {
            assert_eq!(light[key].as_str().unwrap().to_uppercase(), value, "{key}");
        }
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
