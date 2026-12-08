import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import StorageSummary from "./StorageSummary";

export const mount = () => {
  const el = document.createElement("div");
  el.id = "storage-preview";
  el.className = "drive-content";
  el.style.cssText =
    "position:fixed;inset:0;z-index:5000;background:var(--color-surface);overflow:auto";
  document.body.appendChild(el);
  createRoot(el).render(
    <QueryClientProvider client={new QueryClient()}>
      <h1 style={{ font: "var(--type-headline-small)", margin: "0 0 16px" }}>Storage</h1>
      <StorageSummary />
    </QueryClientProvider>
  );
};
