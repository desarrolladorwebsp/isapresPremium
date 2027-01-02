import * as React from "react";
import assert from "node:assert/strict";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { WebsiteJourneyReport } from "../components/admin/website-journey-report";

Object.assign(globalThis, { React });
const client = new QueryClient();
client.setQueryData(["admin", "website-journey", 30], {
  sessions: 1, convertedSessions: 1, totals: [{ event: "PageView", total: 15 }],
  events: [
    { event: "PageView", page: "home", sessions: 1, events: 5 },
    { event: "PageView", page: "quote", sessions: 1, events: 1 },
    { event: "FormStart", page: "home", sessions: 1, events: 2 },
  ],
  sources: [], funnel: [],
});
const output = renderToStaticMarkup(
  <QueryClientProvider client={client}><WebsiteJourneyReport /></QueryClientProvider>
).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
assert.match(output, /Vistas 15 /);
assert.match(output, /Sesiones medidas 1 Vistas únicas por sesión 2 /);
assert.match(output, /Conversión a lead por sesión 100 ?%/);
assert.match(output, /Inicio 1 única · 5 totales/);
client.clear();
console.log("Reporte de vistas y conversión OK");
