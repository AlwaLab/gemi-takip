# Gemi Takip

## 👉 [Haritayı aç: alwalab.github.io/gemi-takip](https://alwalab.github.io/gemi-takip/)

Gemileri adıyla arayıp haritada gören, seçtiklerini takip eden tek sayfalık bir uygulama.
Bilgisayarda ve telefonda, herhangi bir tarayıcıda açılır. Kurulum, hesap ya da anahtar gerekmez.

## Kullanım

- **Ara:** üstten **Gemi** ya da **Liman** seçin. Gemide ad, MMSI ya da IMO yazın. Sonuca dokununca gemi haritada rotası ve
  ayrıntılarıyla açılır.
- **Filtre:** haritada neyin görüneceği buradan tek tek açılıp kapanır. **Takip ettiklerim** ayrı bir seçenektir; öbür
  gemiler türlerine göre açılır (açılışta dökme yük, kargo ve tanker). Bütün türler kapalıyken haritada yalnız takip
  ettikleriniz kalır. Aramada kapalı türler de tek düğmeyle gösterilir. Seçim tarayıcıda hatırlanır. MMSI ya da IMO
  numarası tam yazılırsa gemi türüne bakılmadan bulunur. Haritada bir noktaya dokununca ayrıntısı açılır.
- **Doğa olayları (Filtre içinde):** fırtınalar ve buzdağları (NASA EONET), son 7 günün 6 ve üstü ya da tsunami bilgisi
  yayımlanmış depremleri (USGS), denizde rüzgâr, dalga ve akıntı okları (Open-Meteo). Fırtına açıkken 500 km'den yakındaki
  gemilere uyarı yazılır. 28 knot ve üstü rüzgâr ile 4 m ve üstü dalga renkle ayrılır. Rüzgâr, dalga ve akıntı haritada akar;
  hız güçle artar, noktalar arası ara değerdir. Cihazda "hareketi azalt" açıksa animasyon çalışmaz. Seyir kararı için kullanılmaz.
- **Yalnız dökme yük açıkken:** harita ve arama yalnız dökme yük gemilerini gösterir; ad yazılmazsa
  haritada görünenler listelenir. AIS türü "kargo" der, dökme yük bilgisi AB emisyon raporlarından
  (EMSA THETIS-MRV), ABD (USACE), Tayvan ve Hong Kong liman kayıtlarından ve Wikidata'dan gelir; hiçbirinde olmayanlar "Kargo" görünür. MMSI'si bilinmeyen
  gemiye dokununca sayfa onu canlı kaynakta adı ve IMO numarasıyla arar.
- **Ekle / çıkar:** aramada **+ Ekle**, listede **✕**. Yanlış olursa altta çıkan **Geri al**'a basın.
  Liste o tarayıcıda saklanır.
- **Limanlar:** aramada **Liman** seçilip adı yazılır ya da haritadaki çapa simgesine dokunulur. Liman kartı, seçilen
  çevredeki (5, 10, 20 ya da 40 km) gemileri yanaşmış, demirde, duran ve hareketli diye ayırır. **+ Limanı takip et**
  ile liman listeye girer. "Duran": gemi hareketsizdir ama bağlı mı demirli mi olduğunu bildirmemiştir.
  Alıcının az olduğu limanlarda liste eksik kalır.
- **Hava ve deniz:** gemi kartında, geminin son konumundaki güncel rüzgâr, dalga ve akıntı yazar. Ölçüm değil model
  tahminidir (Open-Meteo, CC BY 4.0, anahtarsız, yalnız ticari olmayan kullanım). Ok gidiş yönünü gösterir.
- **Listeyi taşı:** bir bağlantı kopyalar; öbür cihazda açınca gemiler oraya eklenir.
- **Konumları indir (CSV):** son 24 saat, 7 gün ya da 30 günün konumlarını yarım saat aralıkla indirir.

## Veri kaynağı

Konumlar, arama ve rotalar [Open Waters AIS](https://openwaters.io/ais/) servisinden canlı okunur
(eski kaynak aisstream.io 31 Aralık 2026'da kapanıyor).

- **Kullanım:** kişisel, ticari olmayan kullanım ücretsizdir. Bir şirketin kendi işi için kullanımı
  ticari sayılır ve ücretli plan ister ([koşullar](https://openwaters.io/terms/)).
- **Sınırlar (anahtarsız):** dakikada 120 istek, 12 rota. Sayfa buna göre bekler.
- **Atıf:** haritanın altındaki kaynak satırı kaldırılmamalı.
- **Dağıtım:** AISHub koşulları konumların veri dosyası olarak başkasına verilmesini yasaklar. Bu
  yüzden konumlar depoya yazılmaz; indirdiğiniz CSV'yi yayınlamayın.
- **Kapsam:** alıcıların çoğu kıyıdadır. Açık denizdeki geminin konumu eski olabilir; sayfa
  "x saat önce" diye gösterir. Seyir amacıyla kullanılmaz.

## Dosyalar

```
docs/index.html, viewer.js, style.css   sayfa
docs/data/ships.json       ilk açılışta gelen takip listesi
docs/data/directory.json   IMO ve ad içi arama için gemi adları (aisstream döneminden)
docs/data/emsa.json        dökme yük gemileri (IMO, ad, son yıl), kaynak: EMSA THETIS-MRV; yenilemek için: python -m collector.emsa (openpyxl ister)
docs/data/usa.json         ABD limanlarına uğramış, EMSA'da olmayan dökme yük gemileri, kaynak: USACE (kamu malı); yenilemek için: python -m collector.us_ports
docs/data/asia.json        Tayvan ve Hong Kong limanlarına uğramış dökme yük gemileri; yenilemek için: python -m collector.asia_ports
                           Tayvan: Maritime and Port Bureau, MOTC, "國際商港船舶進出港動態資料" 2020-2026, https://data.gov.tw/dataset/99641,
                           Open Government Data License 1.0 (https://data.gov.tw/license). Hong Kong: Marine Department, DATA.GOV.HK
docs/data/bulk.json        dökme yük gemileri (MMSI, IMO), Wikidata (CC0); aynı komutla yenilenir
docs/data/ports.json       limanlar (ad, ülke, yer), Wikidata (CC0), Natural Earth (kamu malı) ve elle eklenen 4 liman; yenilemek için: python -m collector.ports
docs/data/wikidata.json    ek gemi adları, Wikidata (CC0); yenilemek için: python -m collector.wikidata
docs/data/positions.csv, latest.json    eski toplayıcının kayıtları (arşiv, sayfa kullanmaz)
collector/collect.py, server/, static/, start.bat   aisstream'e bağlı eski araçlar; 31 Aralık'tan sonra çalışmaz
```

Kütüphaneler: Leaflet (BSD-2-Clause), @mapbox/vector-tile ve pbf (BSD-3-Clause).
