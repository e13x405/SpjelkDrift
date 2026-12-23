//! Det som venter på et svar utenfra (passnøkkel, Google). Holdes i minnet, som tellingen av feilede innlogginger:
//! en omstart betyr bare at man må trykke én gang til.

use std::{
    collections::HashMap,
    hash::Hash,
    sync::Mutex,
    time::{Duration, Instant},
};

const VALID: Duration = Duration::from_secs(5 * 60);
/// Hvem som helst kan be om å logge inn, så listen kan ikke få vokse fritt.
const MAX: usize = 10_000;

pub struct Pending<K, T>(Mutex<HashMap<K, (Instant, T)>>);

impl<K, T> Default for Pending<K, T> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<K: Eq + Hash + Clone, T> Pending<K, T> {
    pub fn put(&self, key: K, value: T) {
        let mut map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if map.len() >= MAX {
            map.retain(|_, (t, _)| t.elapsed() < VALID);
            if map.len() >= MAX
                && let Some(oldest) = map.iter().min_by_key(|(_, (t, _))| *t).map(|(k, _)| k.clone())
            {
                map.remove(&oldest);
            }
        }
        map.insert(key, (Instant::now(), value));
    }

    /// Henter og fjerner, så hvert svar bare kan brukes én gang.
    pub fn take(&self, key: &K) -> Option<T> {
        let (t, v) = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(key)?;
        (t.elapsed() < VALID).then_some(v)
    }

    /// Ser uten å fjerne.
    pub fn peek(&self, key: &K) -> Option<T>
    where
        T: Clone,
    {
        let map = self.0.lock().unwrap_or_else(|e| e.into_inner());
        map.get(key)
            .filter(|(t, _)| t.elapsed() < VALID)
            .map(|(_, v)| v.clone())
    }
}
