// The page's behaviour: the app in the hero (three screens, and a Home that keeps receiving
// sign-ups), the agent's eight tools, the record that fills itself in as you scroll, the nav that
// folds into its pill, and the entrances. The sky behind the green parts is in sky.ts. No dependencies.
// Without this file the page still reads.

import { setupSky } from "./sky";

const $ = <T extends Element>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T>(sel));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- 1. the app: three screens behind three pills, and a Home that lives ---------- */
function setupApp() {
  const root = $<HTMLElement>("[data-app]");
  if (!root) return;
  const tabs = $$<HTMLButtonElement>('[role="tab"]', root);
  const views = $$<HTMLElement>('[role="tabpanel"]', root);
  const show = (n: number, focus = false) => {
    const cur = (n + tabs.length) % tabs.length;
    tabs.forEach((t, i) => { t.setAttribute("aria-selected", String(i === cur)); t.tabIndex = i === cur ? 0 : -1; });
    views.forEach((v, i) => { v.hidden = i !== cur; });
    if (focus) tabs[cur].focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => show(i));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight") { e.preventDefault(); show(i + 1, true); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); show(i - 1, true); }
    });
  });

  /* Home keeps filling itself in: a sign-up or a subscription lands, and the figures follow */
  const feed = $<HTMLElement>("[data-feed]", root);
  const people = JSON.parse($<HTMLTemplateElement>("[data-live]", root)?.content.textContent ?? "[]") as Array<{ name: string; mail: string; initials: string }>;
  if (!feed || reduce || !people.length) return;
  let seen = false;
  let at = 0;
  const bump = (key: string) => {
    for (const el of $$<HTMLElement>(`[data-n="${key}"]`, root)) {
      el.textContent = String(Number(el.textContent) + 1);
      el.classList.remove("is-bump");
      void el.offsetWidth;
      el.classList.add("is-bump");
    }
  };
  const arrive = () => {
    if (!seen || document.hidden || views[0].hidden || at >= people.length) return;
    const p = people[at++];
    const paid = at % 3 === 0;
    const first = $<HTMLElement>(".frow", feed);
    const row = document.createElement("p");
    row.className = "frow is-in";
    const av = document.createElement("span");
    av.className = paid ? "av av--green" : "av";
    av.textContent = p.initials;
    const who = document.createElement("span");
    who.className = "frow__who";
    const name = document.createElement("b");
    name.textContent = p.name;
    const mail = document.createElement("small");
    mail.textContent = p.mail;
    who.append(name, mail);
    const chip = document.createElement("em");
    chip.className = paid ? "chip chip--green" : "chip chip--line";
    chip.textContent = paid ? "Subscribed · $29" : "Signed up";
    const when = document.createElement("small");
    when.className = "frow__when";
    when.textContent = "Just now";
    row.append(av, who, chip, when);
    const was = first && $<HTMLElement>(".frow__when", first);
    if (was && was.textContent === "Just now") was.textContent = "1 min ago";
    feed.insertBefore(row, first);
    const rows = $$<HTMLElement>(".frow", feed);
    if (rows.length > 5) rows[rows.length - 1].remove();
    if (paid) {
      bump("subs");
      bump("paying");
      const word = $<HTMLElement>("[data-word]", root);
      if (word) word.textContent = "subscriptions";
    } else bump("signups");
  };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; }, { threshold: 0.2 }).observe(root);
  setTimeout(() => setInterval(arrive, 4200), 1800);
}

/* ---------- 2. the agent's eight tools ---------- */
function setupDesk() {
  const root = $<HTMLElement>("[data-desk]");
  if (!root) return;
  const tabs = $$<HTMLButtonElement>('[role="tab"]', root);
  const outs = $$<HTMLElement>('[role="tabpanel"]', root);
  let cur = Math.max(0, tabs.findIndex((t) => t.getAttribute("aria-selected") === "true"));
  let auto = !reduce;
  let seen = false;

  const countUp = (panel: HTMLElement) => {
    if (reduce) return;
    for (const el of $$<HTMLElement>("[data-count]", panel)) {
      const to = Number(el.dataset.count);
      const t0 = performance.now() + 800;
      el.textContent = "0";
      const step = (t: number) => {
        const p = clamp((t - t0) / 900, 0, 1);
        el.textContent = String(Math.round(to * (1 - (1 - p) ** 3)));
        if (p < 1 && !panel.hidden) requestAnimationFrame(step);
        else el.textContent = String(to);
      };
      requestAnimationFrame(step);
    }
  };
  const show = (n: number, focus = false) => {
    cur = (n + tabs.length) % tabs.length;
    tabs.forEach((t, i) => { t.setAttribute("aria-selected", String(i === cur)); t.tabIndex = i === cur ? 0 : -1; });
    outs.forEach((o, i) => { o.hidden = i !== cur; });
    countUp(outs[cur]);
    if (focus) tabs[cur].focus();
    const tab = tabs[cur];
    const list = tab.parentElement!;
    if (list.scrollWidth > list.clientWidth) list.scrollTo({ left: tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2, behavior: reduce ? "auto" : "smooth" });
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => { auto = false; show(i); });
    t.addEventListener("keydown", (e) => {
      const k = e.key;
      if (k === "ArrowDown" || k === "ArrowRight") { e.preventDefault(); auto = false; show(cur + 1, true); }
      else if (k === "ArrowUp" || k === "ArrowLeft") { e.preventDefault(); auto = false; show(cur - 1, true); }
      else if (k === "Home") { e.preventDefault(); auto = false; show(0, true); }
      else if (k === "End") { e.preventDefault(); auto = false; show(tabs.length - 1, true); }
    });
  });
  root.addEventListener("focusin", () => { auto = false; });
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; }, { threshold: 0.35 }).observe(root);
  setInterval(() => { if (auto && seen && !document.hidden) show(cur + 1); }, 4600);
}

/* ---------- 3. the record that fills itself in ---------- */
function setupFilm(): () => void {
  const stage = $<HTMLElement>("[data-stage]");
  const steps = $$<HTMLElement>("[data-beat-step]");
  if (!stage || !steps.length) return () => {};
  let cur = -1;
  const set = (b: number) => {
    if (b === cur) return;
    cur = b;
    stage.dataset.beat = String(b);
    steps.forEach((s, i) => s.classList.toggle("is-on", i === b - 1));
  };
  return () => {
    const wide = innerWidth >= 960;
    const ref = innerHeight * (wide ? 0.62 : 0.8);
    let b = 0;
    steps.forEach((s, i) => {
      const r = s.getBoundingClientRect();
      const mark = wide ? r.top + r.height / 2 - 40 : r.top + 30;
      if (mark <= ref) b = i + 1;
    });
    set(b);
  };
}

/* ---------- the nav: the bar folds into the pill, the black tab follows the section ---------- */
function setupNav(): (y: number) => void {
  const nav = $<HTMLElement>("[data-nav]");
  const pill = nav && $<HTMLElement>("[data-pill]", nav);
  const ind = pill && $<HTMLElement>("[data-ind]", pill);
  if (!nav || !pill || !ind) return () => {};
  const links = $$<HTMLAnchorElement>("[data-sec]", pill);
  const secs = links.map((a) => document.getElementById(a.dataset.sec ?? ""));
  let here = 0;
  let floating = false;
  const place = () => {
    const a = links[here];
    ind.style.setProperty("--x", `${a.offsetLeft}px`);
    ind.style.setProperty("--w", `${a.offsetWidth}px`);
  };
  const follow = () => { const t0 = performance.now(); const run = (t: number) => { place(); if (t - t0 < 700) requestAnimationFrame(run); }; requestAnimationFrame(run); };
  new ResizeObserver(place).observe(pill);
  document.fonts?.ready.then(place);
  place();
  return (y) => {
    const f = y > 64;
    if (f !== floating) { floating = f; nav.classList.toggle("is-float", f); follow(); }
    let n = 0;
    secs.forEach((s, i) => { if (s && s.getBoundingClientRect().top <= innerHeight * 0.5) n = i; });
    if (n !== here) {
      here = n;
      links.forEach((a, i) => (i === n ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
      follow();
    }
  };
}

function setupRise() {
  const els = $$<HTMLElement>("[data-rise]");
  if (reduce || !("IntersectionObserver" in window)) { els.forEach((el) => el.classList.add("in")); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  els.forEach((el) => io.observe(el));
}

function start() {
  const film = setupFilm();
  const nav = setupNav();
  setupApp();
  setupDesk();
  setupRise();
  setupSky();
  let raf = 0;
  const run = () => { raf = 0; film(); nav(scrollY); };
  const ask = () => { if (!raf) raf = requestAnimationFrame(run); };
  addEventListener("scroll", ask, { passive: true });
  addEventListener("resize", ask);
  run();
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
