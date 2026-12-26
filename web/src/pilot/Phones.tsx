// Saha ekranını telefonlara açma kutusu. Kapalı başlar; adres ve PIN yalnız masanın bilgisayarında görünür.
import { useEffect, useRef, useState } from "react";
import { phoneApi, type PhoneDoor } from "./data";

const FAIL: Record<string, string> = {
  "403": "Bu kurulumda telefonlara açılamıyor.",
  "409": "Bu bilgisayar bir Wi-Fi ağına bağlı görünmüyor.",
  "412": "Bu ağ Windows'ta \"genel\" olarak işaretli, bu yüzden açılmadı. Okul, yurt ya da kafe ağıysa açmayın. Ev ağınızsa Windows'ta Ayarlar, Ağ ve internet, Wi-Fi, ağın özellikleri bölümünde \"Özel ağ\" seçin ve yeniden deneyin.",
};
const WHY: Record<string, string> = { tries: "Çok sayıda yanlış PIN denendiği için telefon girişi kapandı. Açarsanız yeni PIN üretilir.", time: "Dört saat dolduğu için telefon girişi kapandı." };

export function PhonesDialog({ door, set, onClose }: { door: PhoneDoor | null; set: (d: PhoneDoor) => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const run = async (work: Promise<PhoneDoor>) => { setBusy(true); setError(null); try { set(await work); } catch (e) { setError(FAIL[/: (\d{3})$/.exec(String((e as Error).message))?.[1] ?? ""] ?? "İşlem yapılamadı, yeniden deneyin."); } setBusy(false); };
  return <dialog ref={box} className="psources pphones" aria-labelledby="ph-h" onClose={onClose} onClick={(e) => { if (e.target === box.current) box.current.close(); }}><div>
    <header><h1 id="ph-h">Saha ekranı</h1><button type="button" className="pbtn" autoFocus onClick={() => box.current?.close()}>Kapat</button></header>
    <p>Belediye birimi işini görür ve yanıtlar, muhtar mahallesini anlatır. <a className="plink" href="/saha" target="_blank" rel="noreferrer">Bu bilgisayarda aç</a></p>
    <h2>Telefonlar</h2>
    {error && <p className="pwarn" role="alert">{error}</p>}
    {door?.open ? <>
      <dl className="pphones__door"><div><dt>Telefonun tarayıcısına yazın</dt><dd>{door.url}</dd></div><div><dt>PIN</dt><dd className="pphones__pin">{door.pin!.slice(0, 3)} {door.pin!.slice(3)}</dd></div></dl>
      <p role="status">{door.phones ? `${door.phones} telefon girdi.` : "Henüz giren telefon yok."} Dört saat sonra kendiliğinden kapanır.</p>
      <p>Telefonda sayfa açılmıyorsa telefonun aynı Wi-Fi'de olduğuna bakın. Windows izin sorarsa yalnız "Özel ağlar" için izin verin.</p>
      <button type="button" className="pbtn" disabled={busy} onClick={() => void run(phoneApi.close())}>Telefon girişini kapat</button></>
      : <>{door?.why && !error && <p className="pwarn">{WHY[door.why]}</p>}
        <p>Telefonlar bu bilgisayarla aynı ev Wi-Fi'sinde olmalıdır. Açınca bir adres ve PIN çıkar; PIN'i yalnız denemeye katılanlara verin. Bağlantı şifreli değildir, ortak ağlarda kullanmayın.</p>
        <button type="button" className="pbtn pbtn--main" disabled={busy} onClick={() => void run(phoneApi.open())}>{busy ? "Açılıyor…" : "Telefonlara aç"}</button></>}
  </div></dialog>;
}
