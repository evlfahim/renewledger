/**
 * The browser entry point: mounts the Preact app into #root.
 */

import { mount } from "./app.js";
import "./styles.css";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("RenewLedger: #root element not found");
}
mount(root);