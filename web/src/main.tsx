import "@fontsource/host-grotesk/400.css";
import "@fontsource/host-grotesk/500.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Pilot from "./pilot/Pilot";

createRoot(document.getElementById("root")!).render(<StrictMode><Pilot /></StrictMode>);
