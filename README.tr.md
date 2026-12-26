# 72 SAAT – Afet Karar Destek Sistemi

*[English](README.md)*

Muğla'da belediyenin afet masasındaki nöbetçi görevli için bir prototip. Orman yangını, deprem, tsunami, sel ve heyelanda tek soruya cevap verir: **ne oluyor, önce hangi mahalle, belediye olarak şimdi ne yapalım?**

Tatbikat içindir, operasyonel kullanım için değildir; orman idaresinin ve AFAD'ın yerine geçmez.

## Belediye afet masası

Muğla'nın tamamını kapsar, en ayrıntılı bölge Fethiye çevresidir. Eğitim almamış biri için yapıldı: olayı bildir, durumu oku, görevleri onayla, tek sayfa çıktı al. Kaynaklar, sınama sonuçları ve sınırlar tek pencerede toplanır: "Veri ve kaynaklar".

![Yangın masası: Kayaköy'de tatbikat yangını, rüzgârın ittiği yön, numaralı yerleşimler ve durum sütunu](docs/img/pilot-wildfire-desk.webp)

**Orman yangını**

- **Durum** – rüzgâr (tahmin veya elle giriş), rüzgâr yönündeki yerleşimler, uzaklıkları ve aralık olarak kişi sayısı, haritada çizilen yangın sınırı.
- **Yollar** – tek çıkış yolu olan yerleşimler (ildeki 885 yerleşimin 152'si), kapanan yol veya yangın yüzünden yolsuz kalanlar, tehlike alanındaki her yerleşim için çıkış yolu.
- **Su ve itfaiye** – açık yoldan en yakın olanlar; açık haritada olmayan hidrant ve depolar eklenebilir.
- **Görev ve araçlar** – öneriler belediyenin yapabileceği işlerle sınırlıdır, onaydan sonra takip edilir. Rüzgâr, sınır veya yol değişince onaylı plandan farklar listelenir.
- **Haritada işaretleme** – afetin işaretleri (yıkık bina, mahsur kalan, yangın, kapalı yol, sınır) haritanın üstündeki çubukta hep durur. Haritaya basılı tutunca ya da sağ tıklayınca o nokta için "Burada ne var?" diye sorar.
- **Birimler** – masa işi belediye birimine iletir (2025 faaliyet raporundaki Zabıta, Fen İşleri, Temizlik İşleri ve diğerleri); hangi ekibin gideceğine birim karar verir, "alıyoruz" ya da nedeniyle "yapamıyoruz" diye yanıtlar. Dış kurumlar yalnız "istendi" diye yazılır. Durum ekranı özetle, şimdi ilgilenilmesi gerekenlerle ve sahadan gelenlerle açılır.
- **Zamana karşı tatbikat** – Fethiye'de on dakika: tsunami uyarılı deprem ya da heyelanlı sel. Bildirimler peş peşe gelir, birimler kendiliğinden yanıtlar ve çalışır (aynı anda iki iş, tatbikat kuralı), sonunda karne neyin zamanında yapıldığını, neyin geciktiğini ve neyin kaçtığını gösterir. Olaylar ve süreler kurgudur, sıkıştırılmıştır.
- **Saha ekranı** (`/saha`) – büyük düğmeli telefon görünümü. Birim ekibini, personelini, araçlarını ve eksiğini bildirir; işlerini görür, kabul eder ya da edemez, nerede olduğunu ve işin nasıl bittiğini yazar, destek ister. Muhtar önce afeti seçer, yıkık, yangın ya da mahsur kalanı sayı ve notla bildirir; yolu, suyu, elektriği, telefonu ve ihtiyaçları yazar, masanın yanıtını görür. Gönderilmeyen yazı telefonda kalır (D-063), bağlantı yokken gönderilenler sırada bekler. Masa yalnız aynı bilgisayardan açılır. Tatbikatta yalnız saha ekranı, özel Wi-Fi'deki telefonlara altı haneli PIN ile açılabilir; bu, uygulama Windows'ta Docker'sız çalışırken kullanılabilir ve bağlantı şifreli değildir.
- **İnternetsiz** – harita, yer arama ve hesaplar yerel sunucuda çalışır; rüzgâr tahmini ve uydu görüntüsü internet ister. Kayıtlar silinmez, yalnız eklenir.

**Deprem tatbikatı:** son depremlerden biri seçilir (AFAD, USGS), elle girilir ya da 1957 Fethiye depremi (M 7,3) simüle edilir. Masa, yerleşimleri uzaklık kuşağına ve kişi sayısına göre hangi sırayla kontrol edeceğini görür; sahadan bildirilen yıkım, yangın, ulaşılamayan yer ve kapalı yol bu sırayı ve görevleri değiştirir. Sarsıntı geniş bir aralık olarak gösterilir (yaklaşık beş derece); 38 depremde kuvvetli sarsıntı bildirimlerinin %94'ü bu aralığa düştü (D-044). Hasar tahmini yapılmaz.

**Kıyı ve tsunami:** deprem masasının bir bölümü. Alçak kıyıyı (yayımlanmış, hesaplanmış su basma alanının %99,6'sını kapsar, ondan 2,2 kat geniştir, D-048), oradaki kişileri, uyarı sürerken gidilmeyecek 45 resmî toplanma alanını ve yoldan en yakın yüksek yeri gösterir. Varış saati ve su derinliği hesaplanmaz; uyarıyı AFAD ya da Kandilli verir.

**Fethiye depreme hazır mı?** Olay yokken bakılan ekran: 131 resmî toplanma alanı, ve veriden hesaplanan eksik listesi (alana 1 km'den uzakta oturanlar, tek yollu yerleşimler, alçak kıyıdaki kişi, alan, okul ve sağlık yerleri, sağlığa ve itfaiyeye uzak yerleşimler). Her eksiğin yanında yapılacak iş, önerilen birim, durum ve not vardır. "Bu yol kapanırsa kim mahsur kalır?" olay açmadan her yolda denenebilir. Helikopterin inebileceği yerler (pistler ve tam boy futbol sahaları) harita katmanıdır; yolu kapanan yerleşim için en yakını yazılır (D-061). Her işarete dokununca bilgi kartı açılır, her katmanın listesi vardır (D-062). Açık veride olmayan bilgiler, kimde olduğuyla listelenir. Liste tek sayfa basılır. Zemin riskini yayımlanmış 40 sondaj gösterir; yumuşak ova zemini (araziden tahmin: yayımlanmış jeoloji haritasındaki genç çökellerin %74'ünü buldu, hedef %80, D-047) yalnız bir harita katmanıdır, çünkü şehrin çoğu bu zemindedir. Tek bir puan verilmez. Deprem masası büyüklük bilinmeden, yalnız ilçe seçilerek de açılabilir (D-046).

**Sel ve heyelan tatbikatı:** masa, ilçedeki yerleşimleri hangi sırayla arayacağını görür: önce sahadan gelen bildirimler (mahsur kalan, su baskını, heyelan, ulaşılamayan yer), sonra geçmişte su bastığı kayıtlı yerler, sonra kalabalık yerler. Su basan mahalle tek dokunuşla boyanır ya da suyun çevresi elle çizilir; birbirine yakın işaretler sayılı tek etikette toplanır (D-045). Son ve gelecek 24 saatin yağışı model tahmini olarak gösterilir. Dereye yakın alçak yerler haritada "tahmin" etiketiyle gösterilir: su basmış 34 yerleşimin 24'ünü yakaladı, ama bütün yerlerin yarısını işaretlediği için sırayı değiştirmez (D-042, D-044).

**Yapmadıkları:** Varış süresi göstermez. Yayılma modeli, ayarda kullanılmayan yangınlardaki sınavı geçemedi (D-028); bu yüzden ekranda yalnız yön ve uzaklık var. Uzaklıklar OpenStreetMap'e göredir, sahada doğrulanmadı. Henüz giriş sistemi olmadığı için yalnız tatbikat açılabilir; operasyonel kullanım için değildir, orman idaresinin ve AFAD'ın yerine geçmez.

Yöntem, varsayımlar ve kontroller: [docs/decisions.md](docs/decisions.md) (D-028–D-050).

## Demoyu çalıştırma

Docker yeterli. GPU, hesap veya API anahtarı gerekmez.

```bash
git clone https://github.com/Ahmet-Turhan/72-saat.git
cd 72-saat
python scripts/demo_data.py get     # demo veri paketini (~48 MB) indirir, SHA-256 ile doğrular
docker compose up --build
```

Tarayıcıda <http://127.0.0.1:8000> adresini aç. Tatbikat kayıtları `data/pilot/` içinde tutulur. Harita internetsiz çalışır; yalnız uydu görüntüsü, rüzgâr ve yağış tahmini ile son depremler listesi internet ister.

Geliştirme, veri kaynakları ve lisanslar için İngilizce README'ye ve [data/SOURCES.md](data/SOURCES.md) dosyasına bakın.

## Teknik çalışma: uydu görüntüsünden ekip görevine

Proje bu çalışmayla başladı: **büyük bir depremden sonra kara ekipleri ve İHA'lar önce nereye, hangi sırayla gitmeli ve neden?** Referans olay: 6 Şubat 2023 Kahramanmaraş depremleri. Ana sonuçlar üç çalışma bölgesinden gelir (İslahiye, Antakya, Osmaniye); Kahramanmaraş "zor vaka" olarak ayrı raporlanır.

Kodu, modelleri ve raporları bu depodadır. Etkileşimli paneli artık uygulamanın parçası değildir; onu içeren son sürüm [`2cb0b5a`](https://github.com/Ahmet-Turhan/72-saat/tree/2cb0b5a) kaydıdır: `git checkout 2cb0b5a`, aynı komutlar, ardından `/dogrulama` adresi.

![Koordinatör görünümü: bina hasarı, hücre önceliği, ekip konumları ve 72 saatlik zaman çizgisi](docs/img/panel-coordinator.webp)

### Akış

1. **Bina hasarı** – Siamese ResNet-34, deprem öncesi/sonrası uydu görüntüsünden her bina ayak izini (Microsoft Global ML Building Footprints) xBD'nin 4 sınıfına ayırır ve kalibre edilmiş bir güven değeri verir. xBD ile eğitildi, Türkiye'de Copernicus EMS (EMSR648) ile doğrulandı.
2. **Önceliklendirme** – her 250 m hücreye hasarlı bina alanı, nüfus (Meta HRSL) ve yol erişimi (OpenStreetMap) ile şeffaf bir skor verilir; her bileşenin katkısı görünür. Belirsizlik (model güveni, görüntü yok, hizalama güvenilmez) ayrı tutulur. İlk uydu görüntüsü gelene kadar öncelik ShakeMap şiddeti × nüfus × bina yoğunluğundan hesaplanır.
3. **İHA planı** – OR-Tools ile batarya (uçuş süresi) kısıtlı rota; kalkış noktasında batarya değişimi. İHA'lar önce yüksek öncelikli hücreleri doğrular, belirsiz hücreleri tarar (görev değeri = öncelik × belirsizlik).
4. **Kara ekipleri** – OSM yol ağındaki seyahat süresine göre atanır; İHA'nın doğruladığı hücreler önce gelir.
5. **Simülasyon** – SimPy ile gerçek olay zaman çizgisinde T+0…T+72 saat, rüzgâr ve arıza rastgeleliğiyle 50 eşli tekrar; basit yöntemle (İHA için ızgara tarama, ekip için en yakın hücre) karşılaştırma.
6. **Karar paneli** – harita katmanları, gerekçeli öncelik listesi, filo durumu, zaman kaydırıcısı, koordinatör ve saha (tablet) görünümleri, Türkçe ve İngilizce.
7. **PDF rapor** – seçili deprem bölgesinin, zaman kaydırıcısındaki ana ait yazdırılabilir A4 özeti: öncelik haritası, hasar sayıları, gerekçeli öncelik listesi, İHA ve ekip görevleri, simülasyon karşılaştırması (Türkçe veya İngilizce). Yangın bölgelerinin kendi raporu vardır: yangının ulaştığı alan, tehdit altındaki hücreler, hava aracı görevleri ve doğrulama.

### Sonuçlar

**Hasar, xBD test seti** (36.292 bina): piksel düzeyi hasar F1 0,70 (referans yöntem 0,51), bina düzeyi makro F1 0,75 (referans 0,54).

**Hasar, Türkiye – Copernicus EMS karşılaştırması** (eşik bölge dışında seçildi, ana bölgeler): ikili F1 0,30 (referans 0,16), AUC 0,71. xBD'den Türk şehirlerine aktarım sınırlı: ayak izi kayması, eğik çekilmiş deprem sonrası görüntüler (~40°) ve blok düzeyindeki EMS etiketleri uyumu düşürüyor. Yalnızca rastgele tohumu farklı eğitimler arasında AUC 0,07'ye kadar oynuyor; bu yüzden yayındaki model beş eğitimin yeniden kalibre edilmiş ortalaması (D-025, D-026). Sentetik yıkıntı örnekleri eklemek uyumu kötüleştirdi (D-024). Ayrıntılar: [reports/damage_report.md](reports/damage_report.md), [model kartı](docs/model_card_damage.md).

**Planlama, 50 simülasyon tekrarı** – önemli hücrelerin ilk gözlenme süresi (öncelik × belirsizlik ağırlıklı, ortalama):

| Bölge | Basit yöntem | Optimize | Optimize daha iyi |
|---|---|---|---|
| İslahiye | 6,7 sa | 5,7 sa | tekrarların %98'i |
| Antakya | 14,7 sa | 11,5 sa | %100 |
| Osmaniye | 9,7 sa | 8,0 sa | %94 |
| Kahramanmaraş (zor vaka) | 11,3 sa | 9,2 sa | %98 |

Kara ekipleri öncelik ağırlıklı hücrelere 2,2–5,1 saat daha erken ulaşıyor. Hiçbir uçuş batarya sınırını aşmıyor.

İHA ve ekip parametreleri yayımlanmış teknik değerlere dayanan örnek değerlerdir; planlar model çıktısıdır, gerçek bir operasyon kaydı değildir.

### Orman yangını modülü (Muğla, 2021)

Aynı ızgara, önceliklendirme ve panel 2021'deki dört Muğla yangını için çalışır (Marmaris, Köyceğiz, Bodrum–Milas, Milas kuzeyi). Copernicus EMS bu yangınları haritalamadı; referans EFFIS yanık alan sınırlarıdır (MODIS tabanlı).

![Yangın görünümü: yangının ulaştığı hücreler, uydu sıcak noktaları, hücre önceliği, hava aracı görevleri ve su alma noktaları](docs/img/panel-wildfire.webp)

- **Yanık alanı** – Sentinel-2 dNBR (B8A/B12), eşik diğer yangınlarda seçildi: EFFIS'e göre F1 0,90–0,94. Yalnız Avrupa'daki CEMS Wildfire haritalarıyla eğitilen U-Net (yalnız yangın sonrası görüntü, öncesi gerekmez) aynı piksellerde F1 0,90–0,96'ya ulaşıyor (toplam 0,93, dNBR 0,92; CEMS test kümesinde 0,92). Panel dNBR'yi kullanmaya devam eder: kazanç, MODIS tabanlı referansın kabalığı yanında küçük ve dNBR GPU gerektirmez.
- **Yayılım** – NASA FIRMS sıcak noktaları, yangının her hücreye ulaştığı saati verir; her 6 saatte öncelik yalnız o ana kadar görülenle hesaplanır: tehdit (aktif cepheye uzaklık) × maruziyet (insan, bina) × yol erişimi. Tehdit skoru sonraki 24 saatte yanacak hücreleri AUC 0,86–0,97 ile ayırıyor (tüm tespitlere uzaklık: 0,80–0,93).
- **Hava araçları** – su alan uçaklar ve kovalı helikopterler cepheye yakın hücrelere gönderilir, OSM'den alınan en yakın deniz veya gölden su alır. Yalnız tehdide bakan kurala göre, öncelikli görevlendirme dört yangının ikisinde tehdit altındaki yerleşik hücrelere daha çok, ikisinde daha az su götürdü (yangın davranışı ve atışın etkisi modellenmez).

| Yangın | dNBR F1 (EFFIS) | U-Net F1 (EFFIS) | Tehdit AUC (24 sa) | Karşılaştırma AUC |
|---|---|---|---|---|
| Marmaris | 0,94 | 0,95 | 0,93 | 0,91 |
| Köyceğiz | 0,90 | 0,92 | 0,97 | 0,93 |
| Bodrum–Milas | 0,94 | 0,96 | 0,95 | 0,88 |
| Milas kuzeyi | 0,90 | 0,90 | 0,86 | 0,80 |

Yöntem ve sayılar: [docs/decisions.md](docs/decisions.md) (D-022), `reports/fire_*.json`. Hava aracı parametreleri ve filo örnek değerlerdir.

### Senaryo modu (Fethiye)

Uydu görüntüsü ve referans verisi olmayan bir bölge için tatbikat senaryoları. Panelde "senaryo" olarak işaretlidir, doğrulama iddiası yoktur.

- **Deprem, Fethiye** – 1957 Fethiye depremleri (M7,1, M7,3) bugünkü şehirde: USGS ShakeMap Atlas sarsıntısı × nüfus × bina × yol erişimi 72 saat boyunca, İHA'lar keşifte, ekip ataması ve simülasyon gerçek bölgelerdeki gibi. Bina stoku bilinmediği için kırılganlık eğrisiyle hasar tahmini yapılmaz.
- **Orman yangını, Ölüdeniz** – Ölüdeniz üstünde güneybatı rüzgârlı sentetik bir yangın. Yanabilir arazide (ESA WorldCover) rüzgâr yönünde elips biçiminde yayılır; hızı (baş hızı 0,75 km/sa) ve şekli 2021 Muğla yangınlarının gözlenen yayılımından ayarlandı; aynı öncelik ve hava aracı görevlendirmesi bunun üzerinde çalışır. Eğim, nem, gece yavaşlaması ve söndürme yok: tatbikat için üst sınır.

Yöntem ve ayar sayıları: [docs/decisions.md](docs/decisions.md) (D-023).

## Lisans

- Kod: AGPL-3.0.
- Eğitilmiş model ağırlıkları: CC BY-NC-SA 4.0. Yanık alanı modeli CEMS Wildfire (CC BY 4.0) ile eğitildi.
- Demo veri paketi: Maxar Open Data (CC BY-NC 4.0) ve diğer açık kaynaklardan türetilmiştir; yalnızca ticari olmayan kullanım. Yangın katmanları EFFIS (JRC, CC BY 4.0), NASA FIRMS ve Copernicus Sentinel-2 2021 verilerini içerir. Senaryo katmanları USGS ShakeMap Atlas (kamu malı) ve ESA WorldCover 2021 (© ESA WorldCover project, CC BY 4.0) kullanır.

## Sınırlamalar

- EMS etiketleri muhafazakâr ve çoğunlukla blok düzeyinde.
- Kullanılan ShakeMap güncel sürümdür, deprem günü yayımlanan sürüm değildir.
- Ayak izlerinin tarihi tam bilinmiyor.
- Vardiya, ekipman ve veride görünmeyen yol hasarı planlamaya dahil değil.
- Bu bir araştırma prototipidir, operasyonel bir sistem değildir.
