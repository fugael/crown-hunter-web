# CROWN HUNTER — EPOCH D MASTER PLANI (Yavaş ama Ölümcül Av Ritmi & Görünmez Ustalık Öğretimi)

> Taban: `4e76b46` (`paket-d1b`, yerel) · Mimari kırmızı çizgiler korunur (`src/core/` saf, 0 DOM/Three/Howler/localStorage/Node API, Zero-GC, Zero-Synth, katı 4 renk paleti, yerel OFL fontlar, 1:1 TR/EN).

## 1. 3 Sütunlu Tasarım Anayasası

### A) Öğretmek — Görünmez Ustalık
- **30 Saniye Kuralı (TTFA):** `Yeni Sefer` → ilk ok çekişi `<= 20 sn`.
- **Tek Seferde Tek Kural (*Plants vs. Zombies*):** Her düğüm yalnızca 1 yeni mekanik tanıtır; ekranda aynı anda en fazla **1** mikro-ipucu görünür.
- **Ustalık Kapısı (*Portal / Half-Life 2 / Mario 1-1*):** Oyuncu eylemi bizzat yapıp sonucunu görmeden sonraki tehdit açılmaz.
- **Dünya-İçi Çıpalama (*The Gamer's Brain*):** İpuçları köşede değil, nişangâhın altında veya hedefin 3D dünya konumuna bağlı ince etikette çıkar.
- **Geriye Uyumlu Kayıt (`SaveManager.ts`):** `completedLessons.default([])` ve `tutorialsEnabled.default(true)` alanları v2 Zod şemasına eklenir; D1'i geçmiş eski kayıtlarda D1 dersleri tamamlanmış sayılır.

### B) Sıkılmamak — Dokunsal Tatmin & Taktiksel Ödül
- Yavaş tempo ≠ pasif bekleme; her isabet ve karar ağır, net bir ödül verir:
  - **Kafa Vuruşu:** `38 ms` hit-stop + `+0.45 sn` Focus iadesi + ağır vuruş hissi.
  - **Sweet Spot:** `0.55 sn` altın pencere + `+0.06 sn` coyote toleransı.
  - **Disruptor Zinciri:** `1-ok Mini-Shatter` (`35` hasar, `2.2 m`, `+1` ok) + `2+ ok Büyük Pin & Shatter` (`30×ok` hasar, `3.5 m`, `+2` ok).
  - **Karga Cenazesi:** Yerde `3.2 sn` tüy girdabı & sönük altın halka (`1.25x` hasar fırsatı).
  - **Dinamik Tuzak Sinyali:** Karga Fener (`3.5 m`) veya Çatlak Kaya (`2.2 m`) menziline girince altın nabız + titreşim + zincir/çakıl sesi.
  - **Son %25 Stoop Snap:** Dalışın telgrafı (`1.55 sn`) ve ilk %75'i sakin/okunaklıdır; son %25'te pençe kapanışı sert hızlanarak *"eyvah geliyor, Parry zamanı!"* adrenalini yaratır.

### C) Kolay Olmamak — Yavaş ama Ölümcül Gerilim Merdiveni
- Gerilim arcade hız spamından değil; **hassasiyet, ok ekonomisi, rüzgâr ve düğüm merdiveninden** gelir.
- **Hitbox Şişirmesi YOK:** İnce mikro-kenarlık (`+0.03m` normal gövde, `+0.05m` Kemik Yay, `+0.10m` Parry atışı, `+0.025m` kafa) — kafa vuruşu gerçek nişan ister.
- **Gerçek Ok Ekonomisi (`QuiverSystem.ts`):** Çelik ok isabetle değil; **Karga İndir = +1 Ok**, **Parry = +2 Ok**, **Pin & Shatter = maks +2 Ok** ile döner; **Çalı Oku `0.50 sn` max germe** ile atılır.
- **Görünmez RE4 Merhameti:** Yalnızca aynı düğümde **`2+` ardışık yenilgide** devreye girer; ilk 0–1 yenilgide ve hiç ölmeyen oyuncuda **`%0` etki**.

| Düğüm | Rol | Karga / Akış | Hover-Scan (Uç Duraksama) | Baskı & Ekonomik Risk |
|---|---|---|---|---|
| **D1 · Kırık Çit** | Öğren & Sev | `9` karga (`2 → 3 → 4`), `1` jeton, `maxRemaining = 0` | `1.3–1.8 sn` | Rüzgâr kapalı; sakin parabol, Sweet Spot ve 5 ok iadesini öğretir. |
| **D2 · Eski Kavşak** | Rüzgâr & Çifte Ritim | `12` karga, `2` jeton (`1.2 sn` ayrım), `maxRemaining = 0` | `1.0–1.4 sn` (Gözcü `0.75–1.05 sn`) | Rüzgâr açık (`21.5 m/s` sapma!), Çığırtkan `+%25` hız baskısı, Fener + Disruptor. |
| **D3 · Mezarlık Sırtı** | Aynalı Cephe, Zırh & 2-Ok Krizi | `13` karga (`4` Zırhlı), `2` jeton, `maxRemaining = 1` | `0.85–1.2 sn` (Gözcü `0.65–0.95 sn`) | Aynalı uçurum; Kemik Yay (`1.55 sn / 2 ok / 0.50 sn` kilit) tek ıskada sadak krizi. |
| **D4 · Kör Çan (Boss I)** | Tam Ustalık Sınavı | Dokunulmadı (`blind_bell`) | Boss AI kendi ritmi | `420 HP`, `%35` direnç, `120 HP` stun-break tavanı, Faz 2 Çifte Dalış & `%60` kiriş eşiği. |

## 2. 9 Derslik Görünmez Öğretim Müfredatı (`OnboardingDirector`)
1. **Ger & Bırak (D1 · Perde 1, saldırısız):** Tek sakin Leş Kargası; `< %25` kısa tık veya `2.5 sn` beklemede nişangâh altında `[Sol Tık] Basılı Tut`.
2. **Tam Nefes (`%92+`) & Kafa Vuruşu (D1 · Perde 1–2):** Altın nişangâh nabzı + tık sesi; kafadan tek atışta `38 ms` hit-stop + `+0.45 sn` Focus iadesi.
3. **5 Çelik Ok · İade · Çalı Oku (D1 · Perde 2):** Sadak `<= 2` iken sadak üstünde `Karga İndir = +1 Ok`; `0` okta `Çalı Oku`.
4. **Focus Lock (`Space/Shift`) & Parry (D1 · Perde 3):** 1 Gözcü yakın dalışta **tek seferlik korumalı `0.20x` yavaşlama** (maks `1.4 sn`, elde en az 1 ok garantili, ateşle anında `1.0x`) + gaga üstü altın mühür çakması.
5. **Karga Cenazesi (D1 · Perde 4 / D2):** Yerde `3.2 sn` tüy girdabı & sönük altın halka (tamamen görsel *affordance*).
6. **Asılı Yağ Feneri (D2 · Dalga 1):** `4 sn` altın nabız + karga `3.5 m` alanına girince zincir/parıltı sinyali.
7. **Sağ Tık Disruptor & Pin & Shatter (D2 · Dalga 1–2):** **1-ok Mini-Shatter (`35` hasar, `2.2 m`, `+1` ok)** + **2+ ok Büyük Pin & Shatter (`30×ok` hasar, `3.5 m`, `+2` ok)**; saplı okta camgöbeği parıltı.
8. **Zırh Sekmesi → `[3]` Kemik Yay & Çatlak Kaya (D3 · Dalga 1):** Zırh sekince `[3]` altın nabız; ilk Zırhlı Kuzgun kaya koridorundan (`2.2 m`) geçer.
9. **Kalıntı Kuşanma & Boss I Çan Kuralı (Harita D2+ & D4):** Haritada yeni kalıntı nabzı; Kör Çan'da 2 direnç sekmesinde çan üstü `[Sağ Tık] Çanı Sustur`.

## 3. Tamamlanan & Kalan Paket Yol Haritası (`D-1`..`D-7`)
| Paket | Durum / Odak | Kapsam |
|---|---|---|
| **D-1 · Ağır Av Ritmi** | ✅ **TAMAMLANDI** (`61b5cd6`) | İlk dalga nefesleri, dalış freni (`staggerDive`, `-0.10`), `D1–D2 maxRemaining = 0`, temel ağır tempo. |
| **D-1b · Keskin Nişancı Profili** | ✅ **TAMAMLANDI** (`4e76b46`) | `DEFAULT_GRAVITY = -16.5`, `SWEET_SPOT_WINDOW_SEC = 0.55`, `OVERDRAW_THRESHOLD_SEC = 3.4`, `hunter 0.82s / 21.5`, `willow 0.32s / 18.5`, `bone 1.55s / 28`, `FOCUS 0.22x / 3.0s`, ilk yörünge `3.6s`, telgraf `1.55s`, dalış `4.2s`, global CD `2.8s`, lockout `3.8s`, stagger `1.6s`, anti-stall `4.2s`, çifte çarpma `1.2s`, yörünge `0.22–0.42 rad/s` + uç noktalarda `1.3–1.8s` Hover-Scan, D1 `9` / D2 `12` / D3 `13` (`3.0s` sessizlik; D4 dokunulmadı), `[Q]` sessiz yay bırakma, eğimli 6-segmentli koyu `#0E0E10` + altın uçlu `<= 1.2m` balistik nişan yayı. |
| **D-2 · Yavaş ama Ölümcül Kalibrasyon, 1-Ok Mini-Shatter & Ustalık Ödülleri** | ✅ **TAMAMLANDI** | İnce kapsül toleransı (`+0.03m` normal / `+0.05m` Kemik / `+0.10m` Parry / `+0.025m` kafa — arcade şişirme yok); düğüm bazlı Hover-Scan (`D1 1.3–1.8s`, `D2 1.0–1.4s`, `D3 0.85–1.2s`, Gözcü `×0.75`); dalış **son %25 Stoop Snap** hızlanma eğrisi; `< %25` yanlış kısa tık `0` çelik ok israfı + Sweet Spot `+0.06s` coyote; `1-ok Mini-Shatter` (`35` hasar, `2.2m`, `+1` ok) + `2+ ok Büyük Shatter` (`30×ok`, `3.5m`, `+2` ok); kafa vuruşu ödülü (`+0.45s` Focus + `38 ms` ağır hit-stop); `1.15s` i-frame (anti-stunlock) + `1 HP` Son Nefes tam Focus dolumu; `2+` ardışık aynı-düğüm yenilgisinde görünmez RE4 merhameti (ilk 0–1 yenilgide kapalı). |
| **D-3 · `OnboardingDirector` & 17 sn Açılış** | ✅ **TAMAMLANDI** | Saf core `OnboardingDirector`, `SaveManager` `completedLessons.default([])` & `tutorialsEnabled.default(true)`, `c01_opening.json` `39s → ~17.5s`, tek baskın `Yeni Sefer` CTA, `Esc` Avcı Kontrolleri kartı, Ayarlar ipucu aç/kapat/sıfırla, dünya-içi konumsal mikro-etiket. |
| **D-4 · Düğüm 1 4-Perdeli *Kishotenketsu*** | ✅ **TAMAMLANDI** | Saldırısız tek karga (`nonHostile`) → 2 karga + gerçek ok iadesi → 1 Gözcü korumalı `0.20x` Parry vitrini (`parryShowcase`, maks `1.4s`, elde min 1 çelik ok, ateşle anında `1.0x`, veteran bypass) → 2 Leş + 2 Gözcü finali (`8` karga; D2–D4 dokunulmadı). |
| **D-5 · 3-Katmanlı Okunabilirlik & Savaş Tiyatrosu** | ✅ **TAMAMLANDI** | Telgraf kan kırmızısı yön çizgisi (`CrowTelegraphDirLine`) + göz/yay, *Sekiro* ince daralan altın Parry mührü (`CrowParrySeal`, `PARRY_WINDOW_SEC = 0.40s` eşitlemesi + `sweet_spot_chime` ses parıltısı), `3.2s` Karga Cenazesi tüy girdabı & sönük altın halka havuzu (`FUNERAL_VISUAL_POOL_SIZE = 3`), saplı ok camgöbeği Shatter parıltısı (`CrowEmbeddedGlow`). |
| **D-6 · Düğüm 2–4 Dinamik Tuzak Sinyali, Jargonsuz İpuçları & Dalga Nefesi** | ✅ **TAMAMLANDI** | Fener (`3.5m`) / Kaya (`2.2m`) menzil altın halka/titreme + stereo uyarı sesi (`countTargetsInHazardRange`, zero-GC/zero-synth), jargonsuz eylem odaklı TR/EN `cue.*` metinleri, dalga arası `1.2s` mürekkep şeridi (`.ch-wave-banner`), `1 HP` Son Nefes kenar vinyeti, son çelik ok/boş sadak vurgusu ve Harita yeni kalıntı vurgusu. |
| **D-7 · "Bir El Daha" & Çok-Seviyeli Bot Doğrulaması** | ✅ **TAMAMLANDI** | Near-Miss yenilgi satırı + sebebe özel taktik notu (`computeDefeatInsight`), Zafer Kartı sonraki düğüm kancası (`loreCard.hook.node1..4`), Defter okunmamış tüy parıltısı (`.ch-map-notebook-btn--unread`), 2 profilli headless bot doğrulaması (Acemi Bot + Usta Bot). |

## 4. Hedef Denge & Tutundurma Metrikleri
- **İlk Oka Ulaşma (TTFA):** `<= 20 sn`
- **Düğüm 1 Süresi:** `85–120 sn`
- **Saldırılar Arası Minimum Nefes:** `>= 2.8 sn` global CD (`DIVE_IMPACT_SEPARATION_SEC = 1.2 sn`)
- **Kısa Tıklama (`< %25`) Çelik Ok İsrafı:** `0`
- **Görünmez Merhamet Tetiklenmesi:** Aynı düğümde `0–1` yenilgide **`%0`**, yalnızca `2+` ardışık yenilgide aktif
- **Headless Bot Zorluk Merdiveni:**
  - Acemi Bot (ilk deneyim): D1 **`%75–85`**, D3 **`%35–55`** başarı *(D1 öğretir, D3 gerçekten zorlar!)*
  - Usta Bot (kafa vuruşu + rüzgâr telafisi + Parry): D1–D3 **`%95+`** başarı *(beceri her zaman ödüllendirilir!)*
