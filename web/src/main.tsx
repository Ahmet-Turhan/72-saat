import "@fontsource/host-grotesk/400.css";
import "@fontsource/host-grotesk/500.css";
import "@fontsource/atkinson-hyperlegible-mono/400.css";
import "@fontsource/atkinson-hyperlegible-mono/500.css";
import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";

// app.css, App'ten (ve harita stilinden) sonra gelmeli: .map konumunu o belirler
// iki ekranın stilleri çakışmasın diye yalnız açılan ekran yüklenir; eski bölge bağlantıları (?area=, ?view=, ?lang=) çalışmaya devam eder
const validation = location.pathname.startsWith("/dogrulama") || ["area", "view", "lang", "t"].some((k) => new URLSearchParams(location.search).has(k));
const Screen = validation ? lazy(async () => { const app = await import("./App"); await import("./app.css"); return app; }) : lazy(() => import("./pilot/Pilot"));

createRoot(document.getElementById("root")!).render(<StrictMode><Suspense fallback={null}><Screen /></Suspense></StrictMode>);
