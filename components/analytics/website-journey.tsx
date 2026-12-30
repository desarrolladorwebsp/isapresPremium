"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { ShieldCheck, X } from "lucide-react";
import { googleAvailable, setGoogleConsent, syncGooglePage, stopGoogle } from "@/lib/analytics/google-analytics";
import Link from "next/link";
import { getJourneyPage } from "@/lib/analytics/journey";
import {
  isNewJourneyVisit, countJourney, trackSession, readJourneyConsent, trackJourney, writeJourneyConsent, type ConsentChoice,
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

const smartProAvailable = typeof window !== "undefined" && (
  window.location.origin === "https://isaprespremium.cl" ||
  (process.env.NODE_ENV === "development" && process.env.NEXT_PUBLIC_SMARTPRO_LOCAL_PILOT === "1")
);

function consentSnapshot() {
  if (smartProAvailable && window.top === window && readJourneyConsent() !== "denied" &&
      !document.cookie.split(";").some(c => /^isp_smartpro_v1=(allowed|off)$/.test(c.trim()))) return null;
  return window.top !== window ? "unavailable" as const : readJourneyConsent();
}

function serverConsentSnapshot() {
  return "pending" as const;
}

const OPEN_SETTINGS = "isp:open-journey-settings";

export function PrivacySettingsButton() {
  return (
    <button type="button" aria-haspopup="dialog"
      onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS))}
      className="mt-4 min-h-11 rounded-lg border border-brand-green px-4 text-sm font-semibold text-brand-green hover:bg-zinc-50">
      Privacidad y medición
    </button>
  );
}

export function WebsiteJourney() {
  const pathname = usePathname();
  const page = getJourneyPage(pathname ?? "");
  const choice = useSyncExternalStore(subscribeConsent, consentSnapshot, serverConsentSnapshot);
  const ready = choice !== "pending" && choice !== "unavailable";
  const [settings, setSettings] = useState<boolean | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [newVisit] = useState(() => {
    if (typeof window === "undefined") return false;
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return isNewJourneyVisit(navigation?.type, document.referrer, location.origin);
  });
  const policy = pathname === "/politicas";
  useEffect(() => {
    if (!policy) return;
    const open = () => setSettings(true);
    window.addEventListener(OPEN_SETTINGS, open);
    return () => window.removeEventListener(OPEN_SETTINGS, open);
  }, [policy]);
  const visible = ready && (policy ? settings === true :
    !!page && settings !== false && (!choice || (choice === "denied" && newVisit)));
  const counted = useRef<string | null>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!visible || !dialog) return;
    if (policy) dialog.querySelector("button")?.focus({ preventScroll: true });
    // Reserve room to scroll the footer into view, including when Personalizar expands.
    const root = document.documentElement;
    const resize = () => root.style.setProperty("--journey-space", dialog.offsetHeight + "px");
    const observer = new ResizeObserver(resize);
    observer.observe(dialog);
    resize();
    return () => {
      observer.disconnect();
      root.style.removeProperty("--journey-space");
    };
  }, [visible, policy]);

  useEffect(() => {
    if (!ready || !page) {
      counted.current = null;
    } else if (counted.current !== pathname) {
      countJourney("PageView");
      counted.current = pathname;
    }
  }, [ready, page, pathname]);

  useEffect(() => {
    if (ready) syncGooglePage();
  }, [ready, pathname, choice, settings]);

  useEffect(() => {
    window.addEventListener("focus", syncGooglePage);
    return () => {
      window.removeEventListener("focus", syncGooglePage);
      stopGoogle();
    };
  }, []);

  const lastViewed = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !page || !choice || choice === "denied") {
      lastViewed.current = null;
      return;
    }
    if (lastViewed.current !== pathname) {
      trackSession("PageView");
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
  }, [ready, page]);

  function choose(next: ConsentChoice, google = false, allowSmartPro = false) {
    if (smartProAvailable) {
      document.cookie = "isp_smartpro_v1=" + (allowSmartPro ? "allowed" : "off") + "; Path=/; SameSite=Strict" +
        (next === "denied" ? "" : "; Max-Age=15552000") +
        (location.protocol === "https:" ? "; Secure" : "");
    }
    setGoogleConsent(google);
    writeJourneyConsent(next);
    const reload = next !== "marketing" && stopMetaPixel();
    window.dispatchEvent(new Event(CONSENT_CHANGED));
    setSettings(false);
    if (reload) location.reload();
  }

  if (!visible) return null;

  const withGoogle = googleAvailable();
  const withMeta = metaPixelAvailable();
  return (
    <>
      <div aria-hidden="true" className="shrink-0 h-[calc(var(--journey-space,0px)_+_2rem_+_env(safe-area-inset-bottom))]" />
      <dialog open ref={dialogRef} aria-labelledby="journey-title" aria-describedby="journey-copy"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            if (policy) setSettings(null);
            else choose("denied");
          }
        }}
        className="fixed inset-x-0 top-auto bottom-[calc(0.75rem_+_env(safe-area-inset-bottom))] z-[60] mx-auto my-0 max-h-[65dvh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-0 text-sm text-slate-800 shadow-[0_4px_28px_rgba(15,23,42,0.2)]">
        {policy && <button type="button" aria-label="Cerrar sin cambiar preferencias" onClick={() => setSettings(null)}
          className="absolute right-1 top-1 grid size-10 place-items-center rounded-full hover:bg-slate-100">
          <X size={18} />
        </button>}
        <div className="grid gap-1 px-3 py-2.5 sm:grid-cols-[1fr_8rem] sm:items-center sm:gap-4 sm:px-4 sm:py-3 sm:pr-10">
          <div>
            <h2 id="journey-title" className="mb-1 flex items-center gap-1.5 pr-6 text-sm font-semibold leading-5 text-[#0a6b5e] sm:text-base">
              <ShieldCheck size={17} className="shrink-0" /> Cookies para mejorar tu experiencia
            </h2>
            <p id="journey-copy" className="text-[13px] leading-[18px] sm:text-sm">
              Al aceptar, medimos la navegación{withGoogle && " con Google Analytics"}
              {withMeta && " y los anuncios con Meta Pixel"}. No incluimos tus respuestas.
              {smartProAvailable &&
                " Al aceptar, compartimos con SmartPro el canal de llegada y las acciones de esta sesión para medir resultados. En Personalizar puedes elegir solo medición interna."}
            </p>
            <div className="flex flex-wrap items-start gap-x-5 text-xs text-[#0a6b5e]">
              {!policy && <Link href="/politicas" className="py-1.5 underline underline-offset-2">Privacidad</Link>}
              {(withMeta || withGoogle || smartProAvailable) && (
                <details open={policy || choice === "marketing"} className="flex-1">
                  <summary className="cursor-pointer py-1.5 underline underline-offset-2">Personalizar</summary>
                  <button type="button" onClick={() => choose("analytics")}
                    className="mb-1 min-h-10 rounded-lg border border-slate-300 px-3 font-semibold hover:bg-slate-50">
                    Solo medición interna
                  </button>
                </details>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 font-semibold sm:grid-cols-1">
            <button type="button" onClick={() => choose(withMeta ? "marketing" : "analytics", withGoogle, smartProAvailable)} className="min-h-11 rounded-lg bg-[#0a6b5e] px-3 text-white hover:bg-[#07574c]">
              Aceptar
            </button>
            <button type="button" onClick={() => choose("denied")}
              className="min-h-11 rounded-lg border border-slate-300 px-3 hover:bg-slate-50">
              Rechazar
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
