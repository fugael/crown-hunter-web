# Crown Hunter — Audio Asset & Synthesis License Catalog

## 1. Core Procedural Acoustic Synthesis (Active Default)
All active combat SFX, ambience wind/drone layers, and Crow Voice DSP formant sources are **100% original procedural Web Audio synthesis** authored directly in `src/audio/`:
- `src/audio/SfxLibrary.ts`: Karplus-Strong plucked bowstrings, filtered pink/brown noise foley, resonant wood/bone/iron impacts, crystal shatter, and heartbeat synthesis.
- `src/audio/AmbienceController.ts`: Dual-bandpass cliff wind bed, valley breath swells, and bowed-cello tension drone.
- `src/audio/CrowVoiceDsp.ts`: Formant-filtered syllable synthesis + BandPass (1100 Hz, Q=2.8) + WaveShaper + semitone pitch-shift + valley echo chain.

**License:** Project Original (owned by Crown Hunter; zero third-party copyright encumbrance; 100% offline).

---

## 2. External CC0 Foley Override Specification (Optional Drop-In)
Any external CC0 / Public Domain `.ogg` or `.wav` foley file placed in `public/assets/audio/` can override a procedural sound via `SfxLibrary.registerOverride(id, url)` or `DEFAULT_SFX_OVERRIDE_MANIFEST` without changing gameplay code.

| File | Source | Author | License | Notes |
| :--- | :--- | :--- | :--- | :--- |
| *(none yet — 100% procedural active)* | — | — | CC0-1.0 required for additions | Only CC0-1.0 or verified commercial-safe licenses permitted |
