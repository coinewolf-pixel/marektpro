import { createRoot } from "react-dom/client";
import { App } from "./App";
import { applyTheme, savedTheme } from "./prefs";
import "./styles.css";

applyTheme(savedTheme());

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(<App />);
}
