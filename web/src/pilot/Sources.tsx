// Tek "Veri ve kaynaklar" sayfası: bilginin nereden geldiği, nasıl sınandığı ve elimizde olmayanlar. Diğer ekranlar bunları tekrarlamaz.
import { useEffect, useRef, type ReactNode } from "react";
import { num, type MapInfo } from "./data";
import { LIST_DATE, ODD, OFFICIAL, READY, areaName } from "./readiness";

const Part = ({ title, children }: { title: string; children: ReactNode }) => <details><summary>{title}</summary><ul>{children}</ul></details>;
export function Sources({ info, onClose }: { info: MapInfo; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), { visitors: v, facilities: f } = info;
  useEffect(() => { box.current?.showModal(); }, []);
  return <dialog ref={box} className="psources" aria-labelledby="src-h" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}><div>
    <header><h1 id="src-h">Veri ve kaynaklar</h1><button className="pbtn" autoFocus onClick={() => box.current?.close()}>Kapat</button></header>
    <p>72 Saat bir prototiptir, gerçek afette kullanılmak için hazır değildir. Şimdilik yalnız tatbikat kaydı açılır. Hiçbir kuruma kendiliğinden haber göndermez; OGM ve AFAD'ın yerine geçmez.</p>
    <p><span className="src src--forecast">tahmin</span> yazan bilgi hesaptır, ölçüm değildir. Yanında bu yazı olmayan sayılar bir kayıttan ya da listeden gelir.</p>
    <Part title="Harita, yollar ve yerler">
      <li>Yollar ve yer adları: OpenStreetMap ({info.osm_date}). Haritada eksik yol olabilir. Yolun genişliği, köprülerin durumu ve olaydan sonra açık olup olmadığı bilinmez; yalnız işaretlediğiniz yollar kapalı sayılır.</li>
      <li>Arazi örtüsü: ESA WorldCover ({info.landcover_date}). Binalar: Microsoft. İşletme adları: Overture Maps, bir kısmının yeri hatalı olabilir. Uydu görüntüsü: Sentinel-2, 2024.</li>
      <li>Hastane, okul, göl, su deposu, eczane, market, akaryakıt, polis ve jandarma, köprü, liman ve kamp yeri: OpenStreetMap, {info.osm_date.slice(0, 7)}. Haritada olmayan yer yok demek değildir; açık olup olmadıkları ve stokları bilinmez. Su deposu ve hidrant kayıtları çok eksiktir.</li>
      <li>İşaretlere dokununca açılan karttaki telefon, çalışma saati, ölçü ve işleten bilgisi açık haritadan (OpenStreetMap) gelir, aranarak doğrulanmadı. Cep telefonu numaraları kişiye ait olabileceği için alınmadı. Bilgisi olmayan yerde satır boş bırakılmaz, hiç yazılmaz.</li>
      <li>Hidrant katmanı yok: açık haritada Fethiye'de bir hidrant kayıtlı.</li>
      <li>Helikopter yeri: dolu daire haritada kayıtlı pist, içi boş daire dar kenarı en az 50 metre olan futbol sahası. Kılavuz büyük helikopter için 37 metre boş alan ister (FAA, AIM 10-2-3); tel ve direk için pay bırakıldı. Halı sahalar dar ve telle çevrili olduğu için alınmadı. "Helikopter indi" yazan yerler haberlerden doğrulandı.</li>
      <li>Bunlar resmî iniş yeri listesi değildir. Elektrik teli, direk, ağaç ve sahanın kilitli olup olmadığı bilinmez; inişe pilot karar verir. Askerî ve çatı pistleri gösterilmez, özel pistlerde sahibinden izin gerekir. Uzaklıklar kuş uçuşudur.</li>
      <li>İtfaiye: Muğla Büyükşehir Belediyesi 2023 faaliyet raporundaki {f.fire_station.length} istasyon. {f.fire_station.filter((x) => x[3]).length} tanesinin adresi açık veride yok; bunlar yerleşim merkezine kondu ve haritada içi boş görünür.</li>
      <li>Yerleşime uzaklık, haritadaki yerleşim merkezine kuş uçuşu ölçülür; dış mahalle evleri daha yakın olabilir. Su, itfaiye, çıkış yolu ve yüksek yer uzaklıkları yoldandır. Hiçbiri süre değildir.</li>
    </Part>
    <Part title="Kişi sayıları">
      <li>Oturanlar: Meta HRSL nüfus tahmini, en yakın yerleşim adına toplandı. Resmî mahalle nüfusu değildir.</li>
      <li>Konaklayanlar: Kültür ve Turizm Bakanlığı {v.year} geceleme sayıları. İlçe toplamı ve ay dağılımı resmîdir ({v.year} Ağustos ayında Fethiye'de gecede ortalama {num(Math.round(v.districts.Fethiye / 1000) * 1000)} kişi). Mahallelere dağılım, haritadaki konaklama yerlerinden üç ayrı yöntemle tahmin edilir.</li>
      <li>Nüfus yoğunluğu katmanı aynı Meta HRSL tahminidir, yaklaşık 250 metrelik karelere toplandı. Kilometrekarede 100 kişinin altı boyanmaz. Yazın gelenleri içermez.</li>
      <li>İkinci konut, günübirlikçi ve kayıtsız kiralık ev sayılara dahil değildir: açık veri yok.</li>
      <li>Otobüs seferi, herkesin 45 kişilik otobüse bindiği varsayımıdır.</li>
    </Part>
    <Part title="Orman yangını ve rüzgâr">
      <li>Rüzgâr tahmini: Open-Meteo (CC BY 4.0), resmî hava merkezlerinin model tahminlerini yayımlar; yerden 10 m yükseklik. Gerçek bir tahmindir ama sahada ölçüm değildir: vadide ve kıyıda rüzgâr farklı esebilir. Sunucu yalnız yaklaşık konumu gönderir.</li>
      <li>Haritadaki boyalı dilim yayılma tahmini değildir: rüzgârın ittiği yönün iki yanında 45'er derecelik açıdır. Varış saati gösterilmez; denenen yayılma modeli, ayarda kullanılmayan yangınlardaki sınavı geçemedi.</li>
      <li>Çıkış yolu, yangının yakınından ve rüzgâr yönünden en az geçecek biçimde seçilir. Varılan yer en az 5 km uzaktaki büyük bir yerleşimdir, toplanma yeri değildir.</li>
      <li>Suyun dolu olduğu, alınabildiği ve yolun tankere uygunluğu bilinmez. Havuz için sahibinden izin gerekir. Hidrantların asıl listesi Büyükşehir İtfaiyesi'ndedir.</li>
    </Part>
    <Part title="Deprem ve toplanma alanları">
      <li>Deprem listesi: AFAD ve USGS. 1957 depremi: ISC-GEM kataloğu. Derinlik bilinmiyorsa 10 km kabul edilir.</li>
      <li>Kontrol sırası hasar tahmini değildir: önce bildirim gelen, sonra ulaşılamayan, sonra merkeze yakın ve kalabalık yerler. Odağa uzaklığı en az 1,5 kat farklı iki yerden yakın olanı, bildirimlerin belirgin ayrıştığı çiftlerin %93'ünde daha kuvvetli sarsılmış.</li>
      <li>Tahmini sarsıntı: Allen, Wald ve Worden (2012), Mercalli derecesi. Bölgede hissedilmiş 38 depremin halk bildirimleriyle sınandı: kuvvetli sarsıntı bildirimlerinin %94'ü gösterilen aralığa düştü. Dar aralık yalnız %60 tuttuğu için aralık geniş bırakıldı. Sınanan en büyük deprem 7,0; zemin etkisi hesapta yok.</li>
      <li>Yıkılacak bina sayısı verilmez: binaların yaşı, kat sayısı ve taşıyıcı türü açık veri değildir.</li>
      <li>Toplanma alanları: Fethiye Kaymakamlığı listesi, {LIST_DATE}, {OFFICIAL.length} alan.{ODD.length > 0 && ` Şu alanların yeri, yazılan mahallenin sınırı dışında görünüyor: ${ODD.map(areaName).join(", ")}.`}</li>
      <li>Alana uzak oturanlar: 30 m'lik nüfus tahmini ile en yakın alana kuş uçuşu uzaklık. 1 km sınırını (yaklaşık 15 dakika yürüyüş) biz seçtik, resmî ölçüt değildir. Toplam {num(READY.people)} kişi üzerinden hesaplandı.</li>
      <li>Ova zemini: ortalama eğimi %5'in altındaki yerler (Wald ve Allen, 2007). Fethiye'nin jeoloji haritasındaki genç çökellerin %74'ünü buldu; hedef %80 idi. Boyalı olmayan yer güvenli demek değildir.</li>
      <li>Sondajlar: Işık, Ünsal, Gürbüz ve Şişman (2016), 7,0 büyüklüğünde deprem varsayımı. Yerleri şekilden okundu, 100 metre kadar kayabilir. 256 sondajlı 2025 çalışması (Türe ve Çelikkollu, EGU25-103) kıyıya doğru daha yüksek risk bildirdi; haritası açık değil.</li>
    </Part>
    <Part title="Fethiye depreme hazır mı?">
      <li>Eksikler eldeki veriden hesaplanır, resmî denetim sonucu değildir. "Yapılacak" ve "kim" satırları öneridir; durumu ve notu görevli yazar. Tek bir hazırlık puanı verilmez: bilinmeyen çok, puan yanıltır.</li>
      <li>"Bu yol kapanırsa" denemesi açık haritadaki araç yollarına bakar. Toprak yol çıkış sayılmaz, varsa ayrıca yazılır. Hangi yolun depremde kapanacağını tahmin etmez.</li>
      <li>Sağlık yerine ve itfaiyeye 15 km sınırı bizim seçimimizdir, kuş uçuşu ölçülür.</li>
    </Part>
    <Part title="Kıyı ve tsunami">
      <li>Alçak kıyı: denizden en çok 10 m yüksek, kıyıya en çok 2 km uzak yer. Dalga tahmini değildir. Yavuz ve ark. (2022) çalışmasında 3,5 m'lik dalga için hesaplanan su basma alanının %99,6'sını kapsıyor, ondan 2,2 kat geniş. O çalışma ilçe merkezinin güney kıyısını ve diğer ilçeleri içermiyor.</li>
      <li>Yüksek yer: denizden 30 m yüksek ya da kıyıdan 3 km içeride (Kızılhaç ve NOAA önerisi). Yol bazı yerlerde önce kıyıdan geçebilir.</li>
      <li>Dalganın ne zaman geleceği ve nereye varacağı hesaplanmaz. Geçmiş tsunamiler: Altınok ve ark. (2011). 20 dakika: Yalçıner ve ark. (2008), Rodos ile Fethiye arasındaki bir kırılma için.</li>
    </Part>
    <Part title="Sel ve heyelan">
      <li>Arama sırası sel tahmini değildir: önce bildirim gelen, sonra ulaşılamayan, sonra geçmişte kaydı olan yerler. Kayıtlar DSİ Bölge Taşkın Planı 2010'dan ve haberlerden derlendi, eksiktir.</li>
      <li>Dereye yakın alçak yer (mor): yakınındaki dereden en çok 8 metre yüksek yer, araziden hesaplandı. 2018–2026 sellerinde su basan 34 yerin 24'ünü yakaladı, 10'unu kaçırdı. Bu yüzden sırayı değiştirmez; mor olmayan yer güvenli demek değildir.</li>
      <li>Yağış: Open-Meteo model tahmini, ilçe merkezi için. Bilinen dört kuvvetli yağışın ikisinde gerçeğin yarısını gösterdi. Resmî uyarı: mgm.gov.tr</li>
      <li>Heyelan tahmini yoktur: belirleyici olan kayaç türü açık veri olarak bulunamadı.</li>
    </Part>
    <Part title="Görev önerileri">
      <li>Orman Yangınlarıyla Mücadele Yönetmeliği (5 Eylül 2026), Afet ve Acil Durum Müdahale Hizmetleri Yönetmeliği (2022), Muğla afet planı (İRAP), Aralık 2026 selinde açıklanan işler ve genel hazırlık işlerinden derlendi. Bir görevliyle henüz doğrulanmadı.</li>
      <li>Birimler, Fethiye Belediyesi 2025 Faaliyet Raporu'ndaki müdürlüklerdir. Hangi işin hangi birime gideceğini biz dağıttık: su tankeri raporda Temizlik İşleri'nin araçları arasında geçiyor, kalanı müdürlüklerin adına ve görevine göre öneridir.</li>
      <li>Masa işi birime iletir, ekibi birim çıkarır: afet yönetmeliğinde de çalışma grubunun yöneticisi kendi ekiplerini görevlendirir. Birimlerin hazır ekip sayısı açık veri değildir, birim yazana kadar boş kalır. Ekran hiçbir birimi kendiliğinden aramaz.</li>
      <li>Araç parkı aynı raporun 1.3 numaralı tablosudur. Raporun toplamı 258, satırların toplamı 270; hangi aracın hangi birimde olduğu yazmıyor.</li>
      <li>Zamana karşı tatbikatta olaylar kurgudur ve sıkıştırılmıştır: gerçekte saatlere yayılan işler 10 dakikada gelir. Birimlerin yanıt verme, varma ve bitirme süreleri ile aynı anda en çok iki işe ekip çıkarması tatbikat kuralıdır, gerçek kapasite değildir. Karnedeki 2 dakikalık sınır resmî bir süre değildir.</li>
      <li>Saha ekranı telefonun konumunu ve kişi adını almaz: bildirim mahallenin yerine yazılır, muhtar isterse tam yerini haritada seçer. Gönderilmeden bırakılan yazı yalnız o telefonun tarayıcısında, en çok üç gün durur; gönderilince silinir. Birimin ekip, araç ve eksik bilgisi ile ne zaman çıkacağı kendi sözüdür, hesaplanmaz. Nota telefon ya da kimlik numarası yazılırsa kaydedilmez. Telefonlara yalnız masadaki görevli açar: Windows'ta "özel" işaretli ağda, altı haneli PIN ile, en çok dört saat. Telefon yalnız birimin yanıtını, saha bildirimini, mahalle durumunu ve destek isteğini yazabilir. Bağlantı şifreli değildir.</li>
      <li>Kayıtlar silinmez, yalnız eklenir. Giriş sistemi olmadığı için kaydı yapanın kimliği doğrulanmaz.</li>
    </Part>
    <Part title="Belediyeden öğrenilecekler">
      <li>Birimlerin afette çıkarabildiği ekip sayısı, araçların hangi birimde olduğu.</li>
      <li>Binaların yaşı, kat sayısı ve riskli yapı listesi.</li>
      <li>Toplanma alanlarının güncel listesi, büyüklüğü, suyu, tuvaleti ve elektriği. Diğer ilçelerin listeleri.</li>
      <li>Geçici barınma alanlarının yeri: belediye 9 alan olduğunu açıkladı, yerleri yayımlanmadı.</li>
      <li>Bakanlık onaylı mikrobölgeleme haritası: belediye, merkez mahallelerde 1.237 hektar için sıvılaşmaya karşı özel önlem kararı aldı.</li>
      <li>Resmî taşkın, heyelan ve tsunami tahliye haritaları; hidrant listesi.</li>
    </Part>
    <Part title="Teknik çalışma: uydudan hasar tespiti">
      <li>Projenin ilk bölümü, 6 Şubat 2023 depremleri ve 2021 Muğla yangınları üzerinde uydu görüntüsünden hasar tespiti, İHA ve ekip planlamasıdır. Sonuçları ve kodu <a href="https://github.com/Ahmet-Turhan/72-saat" target="_blank" rel="noreferrer">GitHub sayfasındadır</a>.</li>
    </Part>
  </div></dialog>;
}
