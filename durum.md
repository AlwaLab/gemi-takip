# Durum

**Son iş (2026-12-24):** sayfa Open Waters AIS kaynağına geçirildi.

- aisstream.io 31 Aralık 2026'da kapanıyor (sitesinde ve sahibinin açıklamasında yazıyor); 24 Aralık'ta yalnız Kuzey Avrupa verisi geliyordu.
- Arama, konum, rota ve "Tüm gemiler" katmanı tarayıcıdan canlı okunuyor; toplayıcı ve GitHub zamanlayıcısı kalktı.
- Takip listesi tarayıcıda duruyor, bağlantıyla başka cihaza taşınıyor. Ekleme (+ Ekle) ve silme (✕) tek tık, Geri al var. Sayfa değişince index.html içindeki `?v=` sayısı artırılır.
- Dökme yük süzgeci var: `docs/data/bulk.json` (Wikidata, 4,964 kayıt) ve `docs/data/emsa.json` (EMSA THETIS-MRV 2018-2025, 8,451 kayıt) ve `docs/data/usa.json` (ABD liman kayıtları 2018-2023, 709 kayıt); birlikte 11,888 farklı IMO. EMSA'da MMSI yok: 5,842 geminin numarası eldeki dosyalardan geliyor, 2,609'u dokununca adıyla aranıyor (16 gemilik örnekte 11'i bulundu). Haritada 24 saate kadar eski hareketli gemiler de çizilir, 6 saatten eskisi soluktur.

**Bilinen sınırlar:** EMSA, USACE ve Wikidata listelerinde olmayan dökme yük gemileri "Kargo" görünür; açık denizde alıcı az olduğundan konumlar günlerce eski kalabilir; ücretsiz kullanım ticari olmayan amaç içindir; Çin kıyısında denemede gemi çıkmadı; anahtarsız dakikada 12 rota.

**Açık konular:** Asya için incelenen açık kaynaklar, eklenmedi: Tayvan liman kayıtları (data.gov.tw 99641: IMO, MMSI, gemi türü, aylık) ve Hong Kong Marine Department (data.gov.hk, gemi türü var); eski aisstream araçları (collector/collect.py, server/, static/) silinsin mi; GitHub'daki AISSTREAM_API_KEY gizli anahtarı artık gereksiz.
