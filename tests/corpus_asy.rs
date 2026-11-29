//! Korpus-Abdeckung (`sym/`): jede `.asy`-Datei muss fehlerfrei parsen,
//! und die Fenster-Verteilung muss dem Doku-Abschnitt „Symbol-Korpora"
//! entsprechen (4806 Dateien, 9509 Fenster; Slot-0 = 4789 inkl. der
//! 4-feldrigen `WL-SIRW.asy`).
//!
//! Fehlendes `sym/` (Umgebung ohne Korpus, z. B. CI) → Test wird
//! übersprungen, nicht fehlgeschlagen.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use webspice::parse_asy_bytes;

fn collect_asy_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_asy_files(&path, out);
        } else if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("asy"))
        {
            out.push(path);
        }
    }
}

#[test]
fn corpus_asy_all_parse_clean_with_expected_window_slots() {
    let root = Path::new("sym");
    if !root.is_dir() {
        eprintln!("SKIP: sym/ nicht vorhanden");
        return;
    }

    let mut files = Vec::new();
    collect_asy_files(root, &mut files);

    let mut failures: Vec<(PathBuf, String)> = Vec::new();
    let mut slots: BTreeMap<i32, u32> = BTreeMap::new();
    for path in &files {
        let Ok(data) = std::fs::read(path) else {
            failures.push((path.clone(), "Datei lässt sich nicht lesen".to_string()));
            continue;
        };
        match parse_asy_bytes(&data) {
            Ok(sym) => {
                for window in &sym.windows {
                    *slots.entry(window.index).or_insert(0) += 1;
                }
            }
            Err(err) => failures.push((path.clone(), err.to_string())),
        }
    }

    assert!(
        failures.is_empty(),
        "{} .asy-Dateien parse fehlerhaft (erste 10): {failures:?}",
        failures.len()
    );
    assert_eq!(files.len(), 4806, "Anzahl der .asy-Dateien (Doku: 4806)");

    let total: u32 = slots.values().sum();
    assert_eq!(total, 9509, "Gesamtzahl der Fenster (Doku: 9509)");
    assert_eq!(slots.len(), 7, "Anzahl der genutzten Slots");
    assert_eq!(
        slots.get(&0),
        Some(&4789),
        "Slot 0 InstName (inkl. WL-SIRW)"
    );
    assert_eq!(slots.get(&1), Some(&2), "Slot 1 Type");
    assert_eq!(slots.get(&3), Some(&3706), "Slot 3 Value");
    assert_eq!(slots.get(&38), Some(&807), "Slot 38 SpiceModel");
    assert_eq!(slots.get(&39), Some(&81), "Slot 39 SpiceLine");
    assert_eq!(slots.get(&40), Some(&26), "Slot 40 SpiceLine2");
    assert_eq!(slots.get(&123), Some(&98), "Slot 123 Value2");
}
