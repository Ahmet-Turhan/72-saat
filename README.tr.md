# 72 SAAT – Afet Karar Destek Sistemi

*[English](README.md)*

Büyük bir depremden sonraki ilk 72 saat için karar destek prototipi. Koordinatörün sorusuna cevap verir: **kara ekiplerini ve İHA'ları önce nereye, hangi sırayla göndermeliyim ve neden?**

Referans olay: 6 Şubat 2023 Kahramanmaraş depremleri. Ana sonuçlar üç çalışma bölgesinden gelir (İslahiye, Antakya, Osmaniye); Kahramanmaraş "zor vaka" olarak ayrı raporlanır.

![Koordinatör görünümü: bina hasarı, hücre önceliği, ekip konumları ve 72 saatlik zaman çizgisi](docs/img/panel-coordinator.webp)

## Akış

1. **Bina hasarı** – Siamese ResNet-34, deprem öncesi/sonrası uydu görüntüsünden her bina ayak izini (Microsoft Global ML Building Footprints) xBD'nin 4 sınıfına ayırır ve kalibre edilmiş bir güven değeri verir. xBD ile eğitildi, Türkiye'de Copernicus EMS (EMSR648) ile doğrulandı.
2. **Önceliklendirme** – her 250 m hücreye hasarlı bina alanı, nüfus (Meta HRSL) ve yol erişimi (OpenStreetMap) ile şeffaf bir skor verilir; her bileşenin katkısı görünür. Belirsizlik (model güveni, görüntü yok, hizalama güvenilmez) ayrı tutulur. İlk uydu görüntüsü gelene kadar öncelik ShakeMap şiddeti × nüfus × bina yoğunluğundan hesaplanır.
3. **İHA planı** – OR-Tools ile batarya (uçuş süresi) kısıtlı rota; kalkış noktasında batarya değişimi. İHA'lar önce yüksek öncelikli hücreleri doğrular, belirsiz hücreleri tarar (görev değeri = öncelik × belirsizlik).
4. **Kara ekipleri** – OSM yol ağındaki seyahat süresine göre atanır; İHA'nın doğruladığı hücreler önce gelir.
5. **Simülasyon** – SimPy ile gerçek olay zaman çizgisinde T+0…T+72 saat, rüzgâr ve arıza rastgeleliğiyle 50 eşli tekrar; basit yöntemle (İHA için ızgara tarama, ekip için en yakın hücre) karşılaştırma.
6. **Karar paneli** – harita katmanları, gerekçeli öncelik listesi, filo durumu, zaman kaydırıcısı, koordinatör ve saha (tablet) görünümleri, Türkçe ve İngilizce.

## Sonuçlar

**Hasar, xBD test seti** (36.292 bina): piksel düzeyi hasar F1 0,67 (referans yöntem 0,51), bina düzeyi makro F1 0,73 (referans 0,54).

**Hasar, Türkiye – Copernicus EMS karşılaştırması** (eşik bölge dışında seçildi, ana bölgeler): ikili F1 0,30 (referans 0,16), AUC 0,71. xBD'den Türk şehirlerine aktarım sınırlı: ayak izi kayması, eğik çekilmiş deprem sonrası görüntüler (~40°) ve blok düzeyindeki EMS etiketleri uyumu düşürüyor. Ayrıntılar: [reports/damage_report.md](reports/damage_report.md), [model kartı](docs/model_card_damage.md).

**Planlama, 50 simülasyon tekrarı** – önemli hücrelerin ilk gözlenme süresi (öncelik × belirsizlik ağırlıklı, ortanca):

| Bölge | Basit yöntem | Optimize | Optimize daha iyi |
|---|---|---|---|
| İslahiye | 6,7 sa | 5,7 sa | tekrarların %96'sı |
| Antakya | 14,7 sa | 11,4 sa | %100 |
| Osmaniye | 9,7 sa | 8,0 sa | %92 |
| Kahramanmaraş (zor vaka) | 11,2 sa | 9,1 sa | %100 |

Kara ekipleri öncelik ağırlıklı hücrelere 2,3–5,3 saat daha erken ulaşıyor. Hiçbir uçuş batarya sınırını aşmıyor.

İHA ve ekip parametreleri yayımlanmış teknik değerlere dayanan örnek değerlerdir; planlar model çıktısıdır, gerçek bir operasyon kaydı değildir.

## Demoyu çalıştırma

Docker yeterli. GPU, hesap veya API anahtarı gerekmez.

```bash
git clone https://github.com/Ahmet-Turhan/72-saat.git
cd 72-saat
python scripts/demo_data.py get     # demo veri paketini (~3 MB) indirir, SHA-256 ile doğrular
docker compose up --build
```

Tarayıcıda <http://127.0.0.1:8000> adresini aç. Faydalı adresler: `?view=field` (ekip lideri / İHA operatörü görünümü), `?lang=en`, `?area=Antakya&t=60`.

Altlık harita [OpenFreeMap](https://openfreemap.org)'ten gelir; internet yoksa veri katmanları boş zemin üzerinde çalışmaya devam eder.

Geliştirme, veri kaynakları ve lisanslar için İngilizce README'ye ve [data/SOURCES.md](data/SOURCES.md) dosyasına bakın.

## Lisans

- Kod: AGPL-3.0.
- Eğitilmiş model ağırlıkları: CC BY-NC-SA 4.0.
- Demo veri paketi: Maxar Open Data (CC BY-NC 4.0) ve diğer açık kaynaklardan türetilmiştir; yalnızca ticari olmayan kullanım.

## Sınırlamalar

- EMS etiketleri muhafazakâr ve çoğunlukla blok düzeyinde.
- Kullanılan ShakeMap güncel sürümdür, deprem günü yayımlanan sürüm değildir.
- Ayak izlerinin tarihi tam bilinmiyor.
- Vardiya, ekipman ve veride görünmeyen yol hasarı planlamaya dahil değil.
- Bu bir araştırma prototipidir, operasyonel bir sistem değildir.
