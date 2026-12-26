"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { getJourneyPage } from "@/lib/analytics/journey";
import {
  readJourneyConsent, trackJourney, writeJourneyConsent, type ConsentChoice,
} from "@/lib/analytics/journey-client";
import {
  metaPixelAvailable, metaPixelIsActive, startMetaPixel, stopMetaPixel, isMetaDocumentCurrent, trackMetaAction,
} from "@/lib/analytics/meta-pixel";

const CONSENT_CHANGED = "isp:journey-consent";

function subscribeConsent(update: () => void) {
  window.addEventListener(CONSENT_CHANGED, update);
  window.addEventListener("focus", update);
  return () => {
    window.removeEventListener(CONSENT_CHANGED, update);
    window.removeEventListener("focus", update);
  };
}

function consentSnapshot() {
  return window.top !== window ? "unavailable" as const : readJourneyConsent();
}

function serverConsentSnapshot() {
  return "pending" as const;
}

export function WebsiteJourney() {
  const pathname = usePathname();
  const page = getJourneyPage(pathname ?? "");
  const choice = useSyncExternalStore(subscribeConsent, consentSnapshot, serverConsentSnapshot);
  const ready = choice !== "pending" && choice !== "unavailable";
  const [settings, setSettings] = useState(false);
  const lastViewed = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !page || !choice || choice === "denied") {
      lastViewed.current = null;
      return;
    }
    if (lastViewed.current !== pathname) {
      trackJourney("PageView");
      lastViewed.current = pathname;
    }
  }, [choice, page, pathname, ready]);

  useEffect(() => {
    if (!ready) return;
    if (choice !== "marketing" || !page) {
      if (stopMetaPixel()) location.reload();
      return;
    }
    if (metaPixelIsActive()) {
      // A programmatic client navigation should never keep the pixel active.
      if (!isMetaDocumentCurrent()) {
        stopMetaPixel();
        location.reload();
      }
      return;
    }
    startMetaPixel();
  }, [choice, page, pathname, ready]);

  useEffect(() => {
    if (!ready || !page) return;
    const started = new WeakSet<HTMLFormElement>();
    function onFocus(event: FocusEvent) {
      const target = event.target;
      if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement ||
            target instanceof HTMLTextAreaElement)) return;
      const form = target.form;
      const kind = form?.dataset.journeyForm;
      if (!form || (kind !== "home" && kind !== "quote") || started.has(form)) return;
      if (readJourneyConsent() === "denied" || !readJourneyConsent()) return;
      started.add(form);
      trackJourney("FormStart", kind);
      if (kind === "home") trackMetaAction("FormStart");
    }

    function onClick(event: MouseEvent) {
      const element = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(element instanceof HTMLAnchorElement)) return;
      let destination: URL;
      try { destination = new URL(element.href); } catch { return; }
      if (destination.origin === location.origin && destination.pathname === "/cotizador" &&
          location.pathname !== "/cotizador") {
        trackJourney("QuoteClick");
        trackMetaAction("QuoteClick");
      }
      if (destination.hostname === "wa.me" || destination.hostname === "api.whatsapp.com" ||
          destination.protocol === "mailto:" || destination.protocol === "tel:") {
        trackJourney("ContactClick");
        trackMetaAction("Contact");
      }
      if (destination.hostname === "calendly.com") trackJourney("ScheduleClick");

      // Next links normally keep scripts alive during client navigation. Force a
      // fresh document whenever leaving a page with an active advertising pixel.
      if (metaPixelIsActive() && destination.origin === location.origin &&
          destination.href !== location.href && element.target !== "_blank" &&
          !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        // Unload the document normally. Revoking consent here drops queued clicks.
        location.assign(destination.href);
      }
    }

    function onPopState() {
      if (stopMetaPixel()) location.reload();
    }

    document.addEventListener("focusin", onFocus);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPopState);
    return () => {
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPopState);
    };
  }, [ready, page, choice]);

  function choose(next: ConsentChoice) {
    writeJourneyConsent(next);
    const reload = next !== "marketing" && stopMetaPixel();
    window.dispatchEvent(new Event(CONSENT_CHANGED));
    setSettings(false);
    if (reload) location.reload();
  }

  if (!ready || !page) return null;

  if (choice && !settings) {
    return (
      <button type="button" onClick={() => setSettings(true)}
        className="fixed bottom-2 left-2 z-40 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 shadow-sm">
        Privacidad y medición
      </button>
    );
  }

  return (
    <aside aria-label="Preferencias de medición"
      className="fixed bottom-3 left-3 right-3 z-[90] mx-auto max-w-md rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-700 shadow-xl sm:left-4 sm:right-auto">
      <p className="mb-1 font-semibold text-slate-900">Tu privacidad importa</p>
      <p className="leading-snug">Con tu permiso medimos el recorrido y el avance de los formularios para mejorar el sitio. Puedes cambiar tu elección cuando quieras.</p>
      {metaPixelAvailable() && (
        <p className="mt-2 leading-snug">La medición publicitaria de Meta solo se habilita en páginas comerciales autorizadas.</p>
      )}
      <Link href="/politicas" className="mt-2 inline-block text-[#0a6b5e] underline">Política de privacidad</Link>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => choose("analytics")}
          className="rounded-md bg-[#0a6b5e] px-3 py-2 font-semibold text-white">Aceptar medición</button>
        {metaPixelAvailable() && (
          <button type="button" onClick={() => choose("marketing")}
            className="rounded-md border border-[#0a6b5e] px-3 py-2 font-semibold text-[#0a6b5e]">Aceptar también publicidad</button>
        )}
        <button type="button" onClick={() => choose("denied")}
          className="rounded-md border border-slate-300 px-3 py-2 font-medium">Rechazar</button>
      </div>
    </aside>
  );
}
