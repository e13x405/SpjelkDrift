//! Tofaktor med engangskoder fra en autentiseringsapp (TOTP, RFC 6238): 6 sifre, 30 sekunder, SHA-1.
//! Det er det alle vanlige apper støtter (Microsoft Authenticator, Google Authenticator, 1Password).

use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use rand::RngCore;
use sha1::Sha1;

const STEP_SECS: i64 = 30;

/// Ny hemmelighet (160 bit), base32 slik autentiseringsappen vil ha den.
pub fn new_secret() -> String {
    let mut bytes = [0u8; 20];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    BASE32_NOPAD.encode(&bytes)
}

/// Lenken som QR-koden i autentiseringsappen inneholder.
pub fn otpauth_uri(secret: &str, account: &str) -> String {
    let account: String = account
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || "@.-_".contains(c) {
                c.to_string()
            } else {
                "%20".into()
            }
        })
        .collect();
    format!("otpauth://totp/SpjelkDrift:{account}?secret={secret}&issuer=SpjelkDrift&digits=6&period=30")
}

pub fn step_at(unix_secs: i64) -> i64 {
    unix_secs.div_euclid(STEP_SECS)
}

pub fn code_at_step(secret: &str, step: i64) -> Option<String> {
    let key = BASE32_NOPAD
        .decode(secret.trim().to_ascii_uppercase().as_bytes())
        .ok()?;
    let mut mac = Hmac::<Sha1>::new_from_slice(&key).ok()?;
    mac.update(&(step as u64).to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let offset = (hash[19] & 0x0f) as usize;
    let bin = u32::from_be_bytes([
        hash[offset] & 0x7f,
        hash[offset + 1],
        hash[offset + 2],
        hash[offset + 3],
    ]);
    Some(format!("{:06}", bin % 1_000_000))
}

/// Sjekker koden mot forrige, nåværende og neste periode (klokker går litt feil).
/// Returnerer perioden koden gjaldt for, så den kan sperres mot gjenbruk.
pub fn verify(secret: &str, code: &str, now_unix: i64, last_used_step: Option<i64>) -> Option<i64> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let now = step_at(now_unix);
    (now - 1..=now + 1).find(|&step| {
        last_used_step.is_none_or(|last| step > last)
            && code_at_step(secret, step).is_some_and(|expected| constant_eq(&expected, &code))
    })
}

fn constant_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    // Testvektor fra RFC 6238 (SHA-1, nøkkel «12345678901234567890»), avkortet til 6 sifre.
    const RFC_SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn rfc_6238_vektorer() {
        assert_eq!(code_at_step(RFC_SECRET, step_at(59)).unwrap(), "287082");
        assert_eq!(code_at_step(RFC_SECRET, step_at(1111111109)).unwrap(), "081804");
        assert_eq!(code_at_step(RFC_SECRET, step_at(2000000000)).unwrap(), "279037");
    }

    #[test]
    fn godtar_naboperiode_men_ikke_gjenbruk() {
        let now = 1_800_000_000;
        let code = code_at_step(RFC_SECRET, step_at(now) - 1).unwrap();
        let step = verify(RFC_SECRET, &code, now, None).expect("forrige periode godtas");
        assert_eq!(verify(RFC_SECRET, &code, now, Some(step)), None, "samme kode to ganger");
        assert_eq!(verify(RFC_SECRET, "000000x", now, None), None);
        let gammel = code_at_step(RFC_SECRET, step_at(now) - 3).unwrap();
        assert_eq!(verify(RFC_SECRET, &gammel, now, None), None);
    }

    #[test]
    fn ny_hemmelighet_virker() {
        let s = new_secret();
        assert_eq!(s.len(), 32);
        let now = 1_800_000_000;
        let code = code_at_step(&s, step_at(now)).unwrap();
        assert!(verify(&s, &code, now, None).is_some());
        assert!(otpauth_uri(&s, "emil@spjelkdrift.no").starts_with("otpauth://totp/SpjelkDrift:emil@"));
    }
}
