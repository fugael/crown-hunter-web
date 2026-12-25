# CROWN HUNTER — EPOCH D MASTER PLANI (Ağır Av Ritmi, Affedicilik & Görünmez Öğretim)

> Taban: `852618b` (`paket-c7b`, `origin/master` güncel) · Mimari kırmızı çizgiler korunur (`src/core/` saf, 0 DOM/Three/Howler/localStorage/Node API, Zero-GC, Zero-Synth, katı 4 renk paleti, yerel OFL fontlar, 1:1 TR/EN).

## 1. Mimari & Öğretim İlkeleri
- **30 Saniye Kuralı (TTFA):** `Yeni Sefer` → ilk ok çekişi `<= 20 sn`.
- **Tek Seferde Tek Kural (*Plants vs. Zombies*):** Her perde/düğüm yalnızca 1 yeni mekanik tanıtır; ekranda aynı anda en fazla **1** mikro-ipucu görünür.
- **Ustalık Kapısı (*Portal / Half-Life 2 / Mario 1-1*):** Oyuncu eylemi bizzat yapıp sonucunu görmeden sonraki tehdit açılmaz.
- **Dünya-İçi Çıpalama (*The Gamer's Brain*):** İpuçları köşede değil, nişangâhın altında veya hedefin 3D dünya konumuna bağlı ince etikette çıkar.
- **Gerçek Ok Ekonomisi (`QuiverSystem.ts`):** Çelik ok isabetle değil; **Karga İndir = +1 Ok**, **Parry = +2 Ok**, **Pin & Shatter = maks +2 Ok** ile döner; **Çalı Oku `0.40 sn`** içinde kırılır.
- **Geriye Uyumlu Kayıt (`SaveManager.ts`):** `completedLessons` alanı `.default([])` ile v2 Zod şemasına eklenir; D1'i geçmiş eski kayıtlarda D1 dersleri tamamlanmış sayılır.

## 2. 9 Derslik Görünmez Öğretim Müfredatı (`OnboardingDirector`)
1. **Ger & Bırak (D1 · Perde 1, saldırısız):** Tek sakin Leş Kargası; `< %25` kısa tık veya `2.5 sn` beklemede nişangâh altında `[Sol Tık] Basılı Tut`.
2. **Tam Nefes (`%92+`) & Kafa Vuruşu (D1 · Perde 1–2):** Altın nişangâh nabzı + tık sesi; kafadan tek atışta `38 ms` hit-stop + `+0.45 sn` Focus iadesi.
3. **5 Çelik Ok · İade · Çalı Oku (D1 · Perde 2):** Sadak `<= 2` iken sadak üstünde `Karga İndir = +1 Ok`; `0` okta `Çalı Oku (0.4 sn)`.
4. **Focus Lock (`Space/Shift`) & Parry (D1 · Perde 3):** 1 Gözcü yakın dalışta **tek seferlik korumalı `0.20x` yavaşlama** (maks `1.4 sn`, elde en az 1 ok garantili, ateşle anında `1.0x`) + gaga üstü altın mühür çakması.
5. **Karga Cenazesi (D1 · Perde 4 / D2):** Yerde `3.2 sn` tüy girdabı & sönük altın halka (tamamen görsel *affordance*).
6. **Asılı Yağ Feneri (D2 · Dalga 1):** `4 sn` altın nabız + karga `3.5 m` alanına girince zincir/parıltı sinyali.
7. **Sağ Tık Disruptor & Pin & Shatter (D2 · Dalga 1–2):** **1-ok Mini-Shatter (`35` hasar, `2.2 m`, `+1` ok)** + **2+ ok Büyük Pin & Shatter (`30×ok` hasar, `3.5 m`, `+2` ok)**; saplı okta camgöbeği parıltı.
8. **Zırh Sekmesi → `[3]` Kemik Yay & Çatlak Kaya (D3 · Dalga 1):** Zırh sekince `[3]` altın nabız; ilk Zırhlı Kuzgun kaya koridorundan (`2.2 m`) geçer.
9. **Kalıntı Kuşanma & Boss I Çan Kuralı (Harita D2+ & D4):** Haritada yeni kalıntı nabzı; Kör Çan'da 2 direnç sekmesinde çan üstü `[Sağ Tık] Çanı Sustur`.

## 3. 6 Derin Denetim Bulgusu (Plana Dahil)
1. **1-Ok Mini-Shatter (`DisruptorSystem.ts`):** `2` ok zorunluluğu nedeniyle D2 kargaları patlatamadan ölüyordu → `1` okta Mini-Shatter + `2+` okta Büyük Shatter.
2. **Koyu Eğrisel `1.2 m` Nişan Yayı (`ArcherRig.ts`):** Soluk beyaz düz çizgi/ok yerine koyu `#0E0E10` + altın uçlu, rüzgâr/yerçekimine göre eğilen 6-segmentli yay.
3. **Dalış Frenleme (`CrowArchetypeSystem.ts` + `ArenaSimulation.ts`):** Dalıştaki zırhsız kargaya gövdeden isabet `diveProgress - 0.10` frenler; ön zırh sekmesi frenlemez.
4. **Dinamik Tuzak Sinyali (`EnvironmentHazardSystem.ts`):** Karga Fener (`3.5 m`) veya Çatlak Kaya (`2.2 m`) menziline girince altın nabız + titreşim + zincir/çakıl sesi.
5. **Karga Cenazesi Görselleştirmesi (`CrowFuneralSystem.ts`):** `3.2 sn` tüy girdabı & halka (`1.25x` hasar fırsatı).
6. **Tek Baskın `Yeni Sefer` CTA & Öğretici Sıfırlama:** İlk açılışta net birincil düğme; Ayarlar'da `Öğretici İpuçları: Açık/Kapalı` + `İpuçlarını Sıfırla`.

## 4. 7 Mikro-Paket Yol Haritası
| Paket | Odak | Kapsam |
|---|---|---|
| **D-1 · Ağır Av Ritmi** | Tempo, nefes alanı & dalış freni | İlk yörünge `1.85s`, telgraf `1.15s`, dalış `3.1s`, global CD `1.35s`, stagger `0.95s`, anti-stall `1.90s`, lockout `2.00s`, çifte çarpma ayrımı `0.95s`, yörünge `0.48–0.85 rad/s`, D1–D2 `maxRemaining = 0` + `2.2–2.4s` dalga arası sessizlik, Focus `0.30x / 2.1s`, Parry `0.40s`, gövde vuruşu dalış freni (`-0.10`). |
| **D-1b · Keskin Nişancı / Hassas Okçuluk Profili (TAMAMLANDI)** | Ağır parabolik balistik, Hover-Scan Pause, `[Q]` iptali & koyu `1.2m` yay | `DEFAULT_GRAVITY = -16.5`, `SWEET_SPOT_WINDOW_SEC = 0.55`, `OVERDRAW_THRESHOLD_SEC = 3.4`, `hunter 0.82s / 21.5 m/s`, `willow 0.32s / 18.5 m/s`, `bone 1.55s / 28 m/s`, `FOCUS_SLOW_MO_SCALE = 0.22 / 3.0s`, ilk yörünge `3.6s`, telgraf `1.55s`, dalış `4.2s`, global CD `2.8s`, lockout `3.8s`, stagger `1.6s`, anti-stall `4.2s`, çifte çarpma `1.2s`, yörünge `0.22–0.42 rad/s` + uç noktalarda `1.3–1.8s` Hover-Scan duraksaması, D1 `9` / D2 `12` / D3 `13` karga (`3.0s` sessizlik, `1.5–1.6s` aralık; D4 dokunulmadı), `[Q]` sessiz yay bırakma, eğimli 6-segmentli koyu `#0E0E10` + altın uçlu `<= 1.2m` balistik nişan yayı. |
| **D-2 · Okçuluk Affediciliği, 1-Ok Shatter & Merhamet** | His, hitbox & adalet | Lollipop kapsül (`+0.08m` / Kemik `+0.11m` / Parry `+0.14m` / kafa `+0.06m`), `< %25` kısa tık `0` çelik ok israfı, Sweet Spot `+0.06s` coyote, `Overdraw 2.8s` + `[Q]` yay iptali, 1-ok Mini-Shatter, `1.15s` i-frame + anti-stunlock, `1 HP` tam Focus, kafa vuruşu `+0.45s` Focus & `38ms` hit-stop, 2+ yenilgide görünmez RE4 merhameti. |
| **D-3 · `OnboardingDirector` & 17 sn Açılış** | Öğretim motoru & kayıt | Saf core `OnboardingDirector`, `SaveManager` `completedLessons.default([])`, `c01_opening.json` `39s → ~17s`, tek baskın `Yeni Sefer` CTA, `Esc` Avcı Kontrolleri kartı, Ayarlar ipucu aç/kapat/sıfırla, dünya-içi konumsal mikro-etiket. |
| **D-4 · Düğüm 1 4-Perdeli Kishotenketsu** | İlk 2 dk kancası | Saldırısız tek karga → 2 karga + gerçek ok iadesi → 1 Gözcü korumalı `0.20x` Parry vitrini → 2 Leş + 2 Gözcü finali. |
| **D-5 · 3-Katmanlı Okunabilirlik & Koyu Balistik Yay** | Görsel + işitsel dil | Koyu `1.2 m` 6-segmentli eğri nişan yayı + koyu kiriş/ok, telgraf kırmızı göz/kanat/yön çizgisi/çığlık, Parry altın mühür çakması, Cenaze tüy girdabı, saplı ok camgöbeği parıltısı. |
| **D-6 · Düğüm 2–4 Tuzak Sinyali & Dalga Nefesi** | Çevre & ders 6–9 | Fener/Kaya menzil parıltı+sesi, D2/D3/Harita/Boss I bağlamsal işaretleri, dalga arası `1.2s` mürekkep şeridi, `1 HP` Son Nefes & Son Ok draması. |
| **D-7 · “Bir El Daha” & Bot Doğrulaması** | Tutundurma & ölçüm | Near-Miss yenilgi satırı + sebebe özel taktik notu, Zafer Kartı sonraki düğüm kancası, Defter tüy kıvılcımı, headless yeni-oyuncu bot testi. |

## 5. Hedef Metrikler
- İlk Oka Ulaşma (TTFA): `<= 20 sn`
- Düğüm 1 Süresi: `85–120 sn`
- Saldırılar Arası Minimum Nefes: `>= 1.35 sn` (`DIVE_IMPACT_SEPARATION_SEC = 0.95 sn`)
- Kısa Tıklama (`< %25`) Çelik Ok İsrafı: `0`
- Headless Ortalama Oyuncu Botu D1 Başarı: 1. deneme `>= %75`, 2. deneme `>= %95`
