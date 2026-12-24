# Durum

**Son iş (2026-12-24):** sayfa Open Waters AIS kaynağına geçirildi.

- aisstream.io 31 Aralık 2026'da kapanıyor (sitesinde ve sahibinin açıklamasında yazıyor); 24 Aralık'ta yalnız Kuzey Avrupa verisi geliyordu.
- Arama, konum, rota ve "Tüm gemiler" katmanı tarayıcıdan canlı okunuyor; toplayıcı ve GitHub zamanlayıcısı kalktı.
- Takip listesi tarayıcıda duruyor, bağlantıyla başka cihaza taşınıyor. Ekleme (+ Ekle) ve silme (✕) tek tık, Geri al var. Sayfa değişince index.html içindeki `?v=` sayısı artırılır.

**Bilinen sınırlar:** ücretsiz kullanım ticari olmayan amaç içindir; Çin kıyısında denemede gemi çıkmadı; anahtarsız dakikada 12 rota.

**Açık konular:** eski aisstream araçları (collector/collect.py, server/, static/) silinsin mi; GitHub'daki AISSTREAM_API_KEY gizli anahtarı artık gereksiz.
