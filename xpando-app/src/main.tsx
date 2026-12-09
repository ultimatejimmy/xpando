import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import FormWindow from "./FormWindow";
import "./styles.css";
import "./browser.css";
import "./advanced.css";
import "./yamledit.css";
import "./folders.css";
import "./data.css";
import "./apppicker.css";

// The engine opens its question forms in a small window of this app (`index.html?form`).
const isForm = new URLSearchParams(window.location.search).has("form");

createRoot(document.getElementById("root")!).render(<StrictMode>{isForm ? <FormWindow /> : <App />}</StrictMode>);
