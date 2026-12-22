// Arayüz metinleri (TR/EN). Sayılar ve tarihler Intl ile biçimlenir.
export type Lang = "tr" | "en";

const T = {
  tr: {
    title: "72 saat", subtitle: "Deprem sonrası arama-kurtarma karar desteği",
    coordinator: "Koordinatör", field: "Saha ekibi / İHA", area: "Bölge", lang: "Dil",
    headline: "ana bölge", hard_case: "zor vaka", scenario: "senaryo",
    loading: "Veri yükleniyor", error: "Veri alınamadı", retry: "Tekrar dene",
    empty: "Panel verisi yok. Önce scripts/export_panel.py çalıştırılmalı.",
    phasePre: "Ön tahmin: ShakeMap sarsıntısı × nüfus × bina", phasePost: "Hasar katmanı: uydu görüntüsünden bina hasarı",
    damageArrives: "Uydu hasar katmanı", dronesStart: "İHA'lar kalkıyor", teamsStart: "Ekipler sahada",
    play: "Oynat", pause: "Durdur", hours: "sa",
    layer: "Hücre katmanı", lPriority: "Öncelik", lUncertainty: "Belirsizlik", lShaking: "Sarsıntı (MMI)", lDroneValue: "İHA görev değeri",
    buildings: "Binalar", routes: "Rotalar", plan: "Plan", optimized: "Optimize", baseline: "Basit yöntem",
    priorityList: "Öncelik sırası", cell: "Hücre", score: "Skor", why: "Neden", uncert: "Belirsizlik", status: "Durum",
    sawDrone: "İHA gördü", teamThere: "Ekip vardı", pending: "Bekliyor", droneShort: "İHA T+", teamShort: "Ekip T+",
    dDamage: "hasar", dPopulation: "nüfus", dAccess: "erişim", dShaking: "sarsıntı", dBuildings: "bina",
    detail: "Hücre ayrıntısı", components: "Skoru oluşturanlar", uParts: "Belirsizliğin kaynağı",
    uModel: "model kararsızlığı", uNoImage: "görüntü yok", uAlign: "hizalama güvenilmez",
    expDamaged: "Beklenen hasarlı bina", population: "Nüfus", roadDist: "Yola uzaklık", mmi: "Sarsıntı", buildingsN: "Bina sayısı",
    rankNow: "Sıra", close: "Kapat",
    fleet: "Kaynaklar", drones: "İHA", teams: "Kara ekipleri", battery: "Batarya",
    sWaiting: "henüz başlamadı", sFlying: "uçuşta", sGround: "batarya değişimi", sRepair: "arıza / bakım", sDone: "görev bitti",
    sMoving: "yolda", sWorking: "arama yapıyor", sIdle: "boşta", cellsDone: "hücre",
    nextFlight: "Sonraki uçuş", current: "Şu an", upcoming: "Sıradaki görevler", noTask: "Atanmış görev yok",
    comparison: "Simülasyon karşılaştırması", compNote: "Önemli hücrelerin ilk gözlenme süresi, 50 tekrar (öncelik × belirsizlik ağırlıklı)",
    median: "medyan", better: "Optimize plan daha iyi", ofRuns: "tekrarın",
    legendDamage: "Bina hasarı", noDamage: "hasarsız", minor: "az", major: "ağır", destroyed: "yıkılmış", noImage: "görüntü yok",
    preDamageNote: "Hasar katmanı henüz yok: binalar sadece konum olarak gösteriliyor",
    low: "düşük", high: "yüksek", unit: "Birim", scan: "tarama", verify: "doğrulama", search: "arama",
    attribution: "Veri: Copernicus EMS, USGS, Meta HRSL, Microsoft, OpenStreetMap",
  },
  en: {
    title: "72 hours", subtitle: "Post-earthquake search and rescue decision support",
    coordinator: "Coordinator", field: "Field team / drone", area: "Area", lang: "Language",
    headline: "headline area", hard_case: "hard case", scenario: "scenario",
    loading: "Loading data", error: "Could not load data", retry: "Retry",
    empty: "No panel data. Run scripts/export_panel.py first.",
    phasePre: "Pre-imagery estimate: ShakeMap shaking × population × buildings", phasePost: "Damage layer: building damage from satellite imagery",
    damageArrives: "Satellite damage layer", dronesStart: "Drones take off", teamsStart: "Teams on site",
    play: "Play", pause: "Pause", hours: "h",
    layer: "Cell layer", lPriority: "Priority", lUncertainty: "Uncertainty", lShaking: "Shaking (MMI)", lDroneValue: "Drone task value",
    buildings: "Buildings", routes: "Routes", plan: "Plan", optimized: "Optimised", baseline: "Simple method",
    priorityList: "Priority order", cell: "Cell", score: "Score", why: "Why", uncert: "Uncertainty", status: "Status",
    sawDrone: "Drone saw", teamThere: "Team arrived", pending: "Pending", droneShort: "Drone T+", teamShort: "Team T+",
    dDamage: "damage", dPopulation: "population", dAccess: "access", dShaking: "shaking", dBuildings: "buildings",
    detail: "Cell detail", components: "What makes the score", uParts: "Where uncertainty comes from",
    uModel: "model indecision", uNoImage: "no imagery", uAlign: "unreliable alignment",
    expDamaged: "Expected damaged buildings", population: "Population", roadDist: "Distance to road", mmi: "Shaking", buildingsN: "Buildings",
    rankNow: "Rank", close: "Close",
    fleet: "Resources", drones: "Drones", teams: "Ground teams", battery: "Battery",
    sWaiting: "not started", sFlying: "flying", sGround: "battery swap", sRepair: "failure / repair", sDone: "finished",
    sMoving: "on the move", sWorking: "searching", sIdle: "idle", cellsDone: "cells",
    nextFlight: "Next flight", current: "Now", upcoming: "Upcoming tasks", noTask: "No task assigned",
    comparison: "Simulation comparison", compNote: "Time to first observation of important cells, 50 runs (priority × uncertainty weighted)",
    median: "median", better: "Optimised plan better in", ofRuns: "of runs",
    legendDamage: "Building damage", noDamage: "no damage", minor: "minor", major: "major", destroyed: "destroyed", noImage: "no imagery",
    preDamageNote: "No damage layer yet: buildings shown as locations only",
    low: "low", high: "high", unit: "Unit", scan: "scan", verify: "verify", search: "search",
    attribution: "Data: Copernicus EMS, USGS, Meta HRSL, Microsoft, OpenStreetMap",
  },
} as const;

export type Key = keyof (typeof T)["tr"];
export const t = (lang: Lang, k: Key) => T[lang][k];

export const fmt = (lang: Lang, v: number | null | undefined, digits = 1) =>
  v == null || !Number.isFinite(v) ? "–" : v.toLocaleString(lang === "tr" ? "tr-TR" : "en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** T+saat → Türkiye yerel saatiyle tarih (UTC+3). */
export function clock(lang: Lang, originUtc: string, h: number): string {
  const d = new Date(Date.parse(originUtc) + h * 3600e3);
  return d.toLocaleString(lang === "tr" ? "tr-TR" : "en-GB", { timeZone: "Europe/Istanbul", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
