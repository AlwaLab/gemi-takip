# Durum

**Son iş (2026-12-24):** sayfa Open Waters AIS kaynağına geçirildi.

- aisstream.io 31 Aralık 2026'da kapanıyor (sitesinde ve sahibinin açıklamasında yazıyor); 24 Aralık'ta yalnız Kuzey Avrupa verisi geliyordu.
- Filtre menüsü: takip ettiklerim, 7 gemi türü, limanlar, doğa olayları (fırtına, rüzgâr, dalga, akıntı, deprem ve tsunami, buzdağı); hepsi aç/kapa. Tür göndermeyen gemi IMO'su varsa ya da 100 m'den uzunsa ticaret sayılır.
- Arama, konum, rota ve haritadaki gemiler katmanı tarayıcıdan canlı okunuyor; toplayıcı ve GitHub zamanlayıcısı kalktı.
- Takip listesi tarayıcıda duruyor, bağlantıyla başka cihaza taşınıyor. Ekleme (+ Ekle) ve silme (✕) tek tık, Geri al var. Sayfa değişince index.html içindeki `?v=` sayısı artırılır.
- Dökme yük süzgeci var: `docs/data/bulk.json` (Wikidata, 4,964 kayıt) ve `docs/data/emsa.json` (EMSA THETIS-MRV 2018-2025, 8,451 kayıt) ve `docs/data/usa.json` (ABD liman kayıtları 2018-2023, 709 kayıt) ve `docs/data/asia.json` (Tayvan 2020-2026, Hong Kong son iki yılın haftalık listeleri, 4,699 kayıt, 698'i yeni); birlikte 12,586 farklı IMO. Tayvan MMSI de verir, yalnız 2025 ve sonrası kullanılır: 80 gemilik örnekte yenilerin bulunan 35'i de doğruydu, eskilerin 22'sinden 1'i başka gemiydi. EMSA'da MMSI yok: 5,842 geminin numarası eldeki dosyalardan, bir kısmınınki Tayvan'dan geliyor, kalanı dokununca adıyla aranıyor (16 gemilik örnekte 11'i bulundu). Haritada 24 saate kadar eski hareketli gemiler de çizilir, 6 saatten eskisi soluktur.

**Bilinen sınırlar:** Bu listelerin hiçbirinde olmayan dökme yük gemileri "Kargo" görünür; açık denizde alıcı az olduğundan konumlar günlerce eski kalabilir; ücretsiz kullanım ticari olmayan amaç içindir; Çin kıyısında denemede gemi çıkmadı; anahtarsız dakikada 12 rota.

**Açık konular:** Ana kara Çin için açık liman kaydı bulunamadı; eski aisstream araçları (collector/collect.py, server/, static/) silinsin mi; GitHub'daki AISSTREAM_API_KEY gizli anahtarı artık gereksiz.

**Yayınlandı (24.12.2026):** Yeni arayüz (tam ekran harita, yüzen panel, türe göre renkler) ve limanlar (arama, takip, kimler yanaşmış) `?v=10` ile yayında. Liman listesi: `collector/ports.py` (Wikidata, CC0; 4 liman elle, canlı veriyle doğrulandı) → `docs/data/ports.json`. 

**Yayınlandı (24.12.2026, `?v=11`):** gemi kartında rüzgâr, dalga ve akıntı (Open-Meteo, anahtarsız, ticari olmayan kullanım, CC-BY 4.0 atıf, model verisi). Olası sonraki adım: haritada ok katmanı.

**Yayınlandı (24.12.2026, `?v=12`):** yeni Filtre menüsü ve doğa olayları. EONET'in kendi sayfasında lisans adı yok, yalnız sorumluluk reddi var; NASA'nın genel kuralı aksi yazmadıkça CC0.

**Yayınlandı (24.12.2026, `?v=13`):** arama Gemi / Liman diye ikiye ayrıldı; 417 eksik liman eklendi (200'ü başka dilde adlı Wikidata kaydı, 217'si Natural Earth), toplam 4,770. Yalnız Japonca, Kiril ya da Arap harfli adı olan kayıtlar alınmadı. San-Pedro dahil birçok yeni limanda canlı kaynak gemi duymuyor.

**Yayınlandı (24.12.2026, `?v=14`):** doğa olaylarına animasyon (rüzgâr, dalga, akıntı akışı; dönen fırtına, deprem halkası, sallanan buzdağı).
