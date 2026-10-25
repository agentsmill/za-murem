/* Film promocyjny Za Murem z angielskimi napisami (wpis w docs/POSTEP.md z 25.10.2026): ujęcia z prawdziwej gry w Chromium,
   klatka po klatce na udawanym zegarze Playwrighta, złożone ffmpegiem w dwa formaty, 16:9 (1920×1080, układ komputera)
   i 9:16 (1080×1920, układ telefonu), oraz plik napisów .srt.

   Uruchomienie: node tools/promo.ts [16x9|9x16] [--tylko=fragment nazwy ujęcia] [--podglad] [--sklej]
   Bez formatu nagrywa oba. `--podglad` zrzuca co szóstą klatkę i składa z nich arkusz zamiast filmu, `--sklej` tylko
   skleja nagrane już ujęcia. Wynik w shots/promo/ (poza repo): `za-murem-promo-16x9.mp4`, `za-murem-promo-9x16.mp4`
   i `za-murem-promo.srt`; klatki ujęć w shots/promo/<format>/<ujęcie>/.

   Kontrakt.
   - Każde ujęcie ma własny kontekst przeglądarki (bez zapisu gry z poprzedniego ujęcia w localStorage) i udawany zegar
     (`page.clock`), zatrzymany przed wczytaniem strony: klatka filmu to `runFor` 1/30 s i zrzut ekranu, więc tempo filmu
     nie zależy od obciążenia maszyny ani od czasu zrzutu.
     Kawałki mapy rysują workery w prawdziwym czasie; przed nagraniem ujęcie czeka, aż widok będzie gotowy.
   - Gra jest deterministyczna: ziarno, parametry adresu i te same odpowiedzi na okna zarządu dają przy każdym nagraniu
     te same ujęcia. Scena z matką (łańcuch „dobicie”, tryb zombie) wymaga warunków z testu łańcucha
     (tests/unit/watki-tresc-gra.test.ts: Przymorze, ziarno 20, zamrożona pula M1); moment dojścia pod bramę ujęcie mierzy
     próbnym przebiegiem w osobnym kontekście.
   - Napisy, kursor, plansze i zaciemnienie rysuje nakładka `#promo` w samej stronie, czcionkami gry, z czasu ujęcia.
     Ujęcie ruszające stan gry (dzidy, napad, rozkazy) robi to tylko w swojej stronie; gra w repo się nie zmienia. */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { openSession, type Session } from './browser.ts';

const FPS = 30;
const OUT = path.resolve(import.meta.dirname, '../shots/promo');
const ADRES_GRY = 'agentsmill.github.io/za-murem';
/** adres demo Przymorza (public/demo/przymorze.json, pole addr) */
const ADRES_DEMO = 'Obrońców Wybrzeża 2, Gdańsk';

type FormatId = '16x9' | '9x16';
interface Format {
  id: FormatId;
  /** okno w pikselach CSS; obraz to okno razy dsf */
  w: number;
  h: number;
  dsf: number;
  telefon: boolean;
}
const FORMATY: Record<FormatId, Format> = {
  '16x9': { id: '16x9', w: 1280, h: 720, dsf: 1.5, telefon: false },
  '9x16': { id: '9x16', w: 432, h: 768, dsf: 2.5, telefon: true },
};

interface Napis {
  od: number;
  do: number;
  tekst: string;
  /** górna krawędź napisu w procentach wysokości kadru na telefonie (domyślnie z CSS) */
  tel?: number;
}

/** stan nakładki w jednej klatce */
interface Nakladka {
  napis: { tekst: string; a: number; gora?: number } | null;
  kursor: { x: number; y: number; a: number; klik: number } | null;
  czern: number;
  plansza: number;
}

interface Kontekst {
  s: Session;
  page: Page;
  f: Format;
  /** czas ujęcia w sekundach */
  t: number;
  i: number;
  /** dane ujęcia między przygotowaniem a klatkami */
  d: Record<string, unknown>;
  zrobione: Set<string>;
  nak: Nakladka;
}

interface Ujecie {
  nazwa: string;
  sekundy: number;
  /** parametry adresu gry ('' to karta startowa) */
  adres: (f: Format) => string;
  /** karta startowa zamiast gry */
  start?: boolean;
  przygotuj?: (k: Kontekst) => Promise<void>;
  klatka?: (k: Kontekst) => Promise<void>;
  napisy: (f: Format) => Napis[];
  /** treść planszy (HTML w nakładce), widoczność z `nak.plansza` */
  plansza?: (f: Format) => string;
}

/* ---------- czas i ruch ---------- */

const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const gladko = (v: number) => {
  const x = clamp(v);
  return x * x * (3 - 2 * x);
};
/** 0 przed a, 1 po b, gładko pomiędzy */
const miedzy = (t: number, a: number, b: number) => gladko((t - a) / (b - a));
/** widoczność z narastaniem i wygasaniem */
const okno = (t: number, od: number, doo: number, zanik = 0.18) =>
  Math.min(miedzy(t, od, od + zanik), 1 - miedzy(t, doo - zanik, doo));
type Punkt = [number, number];
const lerp = (a: Punkt, b: Punkt, v: number): Punkt => [a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v];
/** pozycja na trasie [czas, punkt]: stoi w punkcie, potem jedzie gładko do następnego */
function trasa(t: number, kroki: [number, Punkt][]): Punkt {
  for (let k = kroki.length - 1; k > 0; k--) {
    const [t0, p0] = kroki[k - 1];
    const [t1, p1] = kroki[k];
    if (t >= t0) return lerp(p0, p1, miedzy(t, t0, t1));
  }
  return kroki[0][1];
}
/** puls kliknięcia: 0 poza oknem, rośnie od 0 do 1 przez 0,35 s od chwili kliknięcia */
const puls = (t: number, kiedy: number) => (t >= kiedy && t < kiedy + 0.35 ? (t - kiedy) / 0.35 : 0);

/** robi `fn` raz, w pierwszej klatce od chwili `kiedy` */
async function raz(k: Kontekst, kiedy: number, klucz: string, fn: () => Promise<unknown>) {
  if (k.t + 1e-6 < kiedy || k.zrobione.has(klucz)) return;
  k.zrobione.add(klucz);
  await fn();
}

const czekaj = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- strona ---------- */

function css(f: Format): string {
  const tel = f.telefon;
  return `
#promo { position: fixed; inset: 0; pointer-events: none; z-index: 2147483000; }
#promo .napis { position: absolute; left: 50%; ${tel ? 'top: 61%' : 'bottom: 12%'}; transform: translateX(-50%);
  width: max-content; max-width: ${tel ? '80%' : '74%'}; box-sizing: border-box; text-align: center;
  font: 700 ${tel ? 29 : 37}px/1.12 var(--f-sign); letter-spacing: 0.01em; color: #fbf8f0;
  background: rgba(17, 19, 21, 0.95); border-left: ${tel ? 5 : 6}px solid var(--lamp);
  padding: 0.3em 0.7em 0.36em; box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5); opacity: 0; }
#promo .kursor { position: absolute; left: 0; top: 0; width: 26px; height: 32px; opacity: 0;
  filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.6)); }
${
  tel
    ? `/* na telefonie palec zamiast strzałki myszy */
#promo .kursor svg { display: none; }
#promo .kursor { width: 30px; height: 30px; margin: -13px 0 0 -13px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.45); border: 2px solid rgba(255, 255, 255, 0.85); }`
    : ''
}
#promo .ring { position: absolute; left: 0; top: 0; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
  border: 3px solid var(--lamp); opacity: 0; }
#promo .czern { position: absolute; inset: 0; background: #000; opacity: 0; }
#promo .pl { position: absolute; inset: 0; opacity: 0; display: flex; flex-direction: column; align-items: center;
  justify-content: center; text-align: center; gap: ${tel ? 22 : 18}px;
  background: rgba(22, 25, 27, 0.55); backdrop-filter: blur(6px) brightness(0.55) saturate(0.8); }
#promo .pl .sign.big { transform: scale(${tel ? 1.15 : 1.9}); transform-origin: center; margin: ${tel ? '10px 0 18px' : '60px 0 70px'}; }
#promo .pl .linia { font: 700 ${tel ? 30 : 40}px/1.15 var(--f-sign); color: #fbf8f0; max-width: 88%; }
#promo .pl .url { font: 700 ${tel ? 25 : 34}px/1.2 var(--f-sign); color: var(--lamp); letter-spacing: 0.02em; }
#promo .pl .male { font: 500 ${tel ? 15 : 18}px/1.4 var(--f-body); color: var(--ink-dim); max-width: 86%; }
#promo .pl .atrybucja { position: absolute; bottom: ${tel ? 26 : 22}px; left: 0; right: 0;
  font: 500 ${tel ? 12 : 14}px/1.4 var(--f-body); color: var(--ink-dim); }
${
  tel
    ? ''
    : `/* hak: karta matki z lewej, postacie i napisy z prawej, mapa mniej przyciemniona */
body.promo-hak .modal { place-items: center start; padding-left: 6%; background: rgb(12 14 16 / 0.38); }
body.promo-hak .sheet { transform: scale(1.1); transform-origin: left center; }
body.promo-hak #promo .napis { left: 78%; max-width: 40%; }
/* zarząd: karta osoby z lewej, napis na prawo od niej */
body.promo-zarzad #promo .napis { left: 63%; max-width: 68%; }`
}
${'' /* bałagan gry, który w filmie zasłania obraz: dymki, licznik klatek, panel celów */}
#hint, #fps, #goals { visibility: hidden !important; }
`;
}

const STRZALKA =
  '<svg viewBox="0 0 26 32" width="26" height="32"><path d="M2 2 L2 25 L8 19.5 L12.5 29 L17 27 L12.6 17.8 L20.5 17.8 Z" fill="#fff" stroke="#111" stroke-width="2" stroke-linejoin="round"/></svg>';

async function wstawNakladke(page: Page, f: Format, plansza: string) {
  await page.addStyleTag({ content: css(f) });
  await page.evaluate(
    ([strzalka, plansza]) => {
      const d = document.createElement('div');
      d.id = 'promo';
      d.innerHTML = `<div class="pl">${plansza}</div><div class="napis"></div><div class="ring"></div><div class="kursor">${strzalka}</div><div class="czern"></div>`;
      // tabliczka z karty startowej w planszy: ta sama, z CSS gry
      const znak = document.querySelector('#start .sign.big');
      const miejsce = d.querySelector('.pl .znak');
      if (znak && miejsce) miejsce.replaceWith(znak.cloneNode(true));
      document.body.append(d);
    },
    [STRZALKA, plansza] as const,
  );
}

async function ustawNakladke(page: Page, n: Nakladka) {
  await page.evaluate((n) => {
    const d = document.getElementById('promo')!;
    const napis = d.querySelector<HTMLElement>('.napis')!;
    if (n.napis) {
      if (napis.textContent !== n.napis.tekst) napis.textContent = n.napis.tekst;
      napis.style.opacity = String(n.napis.a);
      napis.style.top = n.napis.gora === undefined ? '' : `${n.napis.gora}%`;
    } else napis.style.opacity = '0';
    const kursor = d.querySelector<HTMLElement>('.kursor')!;
    const ring = d.querySelector<HTMLElement>('.ring')!;
    if (n.kursor) {
      kursor.style.opacity = String(n.kursor.a);
      const s = n.kursor.klik > 0 ? 1 - 0.15 * Math.sin(n.kursor.klik * Math.PI) : 1;
      kursor.style.transform = `translate(${n.kursor.x - 2}px, ${n.kursor.y - 2}px) scale(${s})`;
      ring.style.opacity = n.kursor.klik > 0 ? String(1 - n.kursor.klik) : '0';
      ring.style.transform = `translate(${n.kursor.x}px, ${n.kursor.y}px) scale(${0.4 + n.kursor.klik})`;
    } else {
      kursor.style.opacity = '0';
      ring.style.opacity = '0';
    }
    d.querySelector<HTMLElement>('.czern')!.style.opacity = String(n.czern);
    d.querySelector<HTMLElement>('.pl')!.style.opacity = String(n.plansza);
  }, n);
}

/** Udawany zegar zatrzymany przed wczytaniem strony: sam `install()` zostawia go płynącego w prawdziwym czasie, a wtedy
    klatka filmu dostawała 1/30 s plus tyle, ile trwał zrzut ekranu (pełne nagranie szło dwa razy szybciej niż podgląd). */
async function zegar(page: Page) {
  const t0 = new Date('2026-10-25T12:00:00Z').getTime();
  await page.clock.install({ time: t0 });
  await page.clock.pauseAt(t0 + 1000);
}

/** pompuje udawany zegar, aż warunek w stronie będzie prawdziwy (z przerwą w prawdziwym czasie dla workerów i sieci) */
async function pompuj(page: Page, warunek: () => boolean, co: string, krok = 16, limit = 1500) {
  for (let k = 0; k < limit; k++) {
    if (await page.evaluate(warunek)) return;
    await page.clock.runFor(krok);
    await czekaj(12);
  }
  throw new Error(`nie doczekałem się: ${co}`);
}

/** gra wczytana; potem widok gotowy (kawałki mapy dorysowane, czcionki wczytane) */
async function gotowaGra(page: Page) {
  await pompuj(page, () => !!(window.zm?.ready && window.zm.sim), 'gra', 50);
  await gotowyWidok(page);
}
async function gotowyWidok(page: Page) {
  await page.clock.runFor(50);
  await pompuj(page, () => !!window.zm?.idle() && document.fonts.status === 'loaded', 'widok');
  await page.clock.runFor(50);
}

/** ustawia kamerę (kafelki) */
const kamera = (page: Page, x: number, y: number, zoom: number) =>
  page.evaluate(([x, y, z]) => window.zm!.setCam(x, y, z), [x, y, zoom] as const);

/** punkt ekranu (px CSS) dla kafelka */
const ekran = (page: Page, x: number, y: number) =>
  page.evaluate(([x, y]) => window.zm!.screenOf(x, y), [x, y] as const) as Promise<Punkt>;

/** środek elementu (px CSS) */
async function srodek(page: Page, sel: string): Promise<Punkt> {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`nie ma elementu ${sel}`);
  return [b.x + b.width / 2, b.y + b.height / 2];
}

/** odpowiada na okno zarządu jak boty i zrzuty (pierwszy dostępny wybór, karta nocy zatwierdzona, uchwała odłożona) */
async function odpowiedz(page: Page, p: string) {
  // `ff` przy oknie już otwartym oddaje jego ton (np. 'noc'), a nie rodzaj, więc okno rozpoznajemy po przyciskach
  for (const sel of [
    '#sheet .choices [data-act="event"]:not([disabled])',
    '#sheet [data-act="law-skip"]',
    '#sheet [data-act="night-go"]',
    '#sheet [data-act="report-ok"]',
  ])
    if (await page.locator(sel).count()) return page.locator(sel).first().click();
  throw new Error(`nieznane okno ${p}`);
}

const tick = (page: Page) => page.evaluate(() => window.zm!.sim!.st.tick);

/** `ff` o dokładnie n ticków (liczy ticki z minut jako round(minuty / 60 · 800)) */
const ffTicki = (page: Page, n: number) => page.evaluate((n) => window.zm!.ff((n * 60) / 800), n);

/* ---------- ujęcia ---------- */

/** Warunki z testu łańcucha „dobicie”: jeden wątek sezonu, zamrożona pula M1, dym „już był”. */
async function ustawDobicie(page: Page) {
  await page.evaluate(async () => {
    // moduł z serwera Vite to ten sam egzemplarz, którego używa gra
    const load = (p: string) => import(/* @vite-ignore */ p);
    const { M1_EVENTS } = (await load('/src/gov/wydarzenia.ts')) as typeof import('../src/gov/wydarzenia.ts');
    const g = window.zm!.gov!;
    for (const e of M1_EVENTS) g.ev.last[e.id] = 1e12;
    g.ev.done.dym = true;
    g.watki = { wybrane: ['dobicie'], haki: {}, krok: {} };
  });
}

const ADRES_HAK = '?demo=przymorze&tryb=zombie&speed=0&lang=en&seed=20';

/** Jeden krok przewijania do sceny z matką: `ff(10)` (133 ticki, sześć kroków zarządu) i odpowiedź na okno, które
    przerwało przewijanie. Próba i nagranie robią tę samą sekwencję kroków, więc kroki zarządu i odpowiedzi wypadają w tych
    samych tickach (inny podział przewijania daje inne tempo kart i inną grę: przy krokach po 20 ticków matka nie przychodzi).
    Oddaje true, gdy otworzyła się karta matki. */
async function krokDobicia(page: Page): Promise<boolean> {
  const p = await page.evaluate(() => window.zm!.ff(10));
  if (p === 'wydarzenie' && (await page.evaluate(() => window.zm!.gov!.ev.active?.id)) === 'dobicie_1') return true;
  if (p) await odpowiedz(page, p);
  return false;
}

/** próbny przebieg: po ilu krokach `krokDobicia` matka staje pod bramą */
async function probaDobicia(s: Session, f: Format): Promise<number> {
  const ctx = await s.browser.newContext({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: f.dsf });
  const page = await ctx.newPage();
  await zegar(page);
  await page.goto(s.base + ADRES_HAK);
  await pompuj(page, () => !!(window.zm?.ready && window.zm.sim), 'gra (próba)', 50);
  await ustawDobicie(page);
  for (let k = 1; k <= 1000; k++)
    if (await krokDobicia(page)) {
      await ctx.close();
      return k;
    }
  throw new Error('matka nie doszła pod bramę');
}

/** ile kroków przewijania przed kartą matki zaczyna się nagranie (krok to 133 ticki: przy 3× 2,2 s marszu) */
const MARSZ = 2;

const hak: Ujecie = {
  nazwa: 'hak',
  sekundy: 7.8,
  adres: () => ADRES_HAK,
  przygotuj: async (k) => {
    const kroki = await probaDobicia(k.s, k.f);
    await ustawDobicie(k.page);
    for (let i = 1; i <= kroki - MARSZ; i++)
      if (await krokDobicia(k.page)) throw new Error('karta matki przyszła wcześniej niż w próbie');
    console.log(`  matka pod bramą po ${kroki} krokach, nagranie od ticku ${await tick(k.page)}`);
    // zarząd z dzidami: wszystkie trzy wybory na karcie dostępne (dobicie wymaga dzidy, jak w teście łańcucha)
    await k.page.evaluate(() => {
      for (const q of window.zm!.sim!.st.pawns) if (q.kind === 'core') q.weapon = 'dzida';
    });
    await ustawKamereHaku(k, 1);
    await gotowyWidok(k.page);
  },
  klatka: async (k) => {
    await raz(k, 0, 'tempo', () => k.page.keyboard.press('Digit2'));
    const otwarta = await k.page.evaluate(
      () => window.zm!.gov!.ev.active?.id === 'dobicie_1' && !document.getElementById('modal')!.hidden,
    );
    if (otwarta && k.d.otwarta === undefined) {
      k.d.otwarta = k.t;
      if (!k.f.telefon) {
        const przyciski = await k.page.locator('#sheet .choices [data-act="event"]').all();
        const srodki: Punkt[] = [];
        for (const b of przyciski) {
          const r = (await b.boundingBox())!;
          srodki.push([r.x + r.width * 0.42, r.y + r.height * 0.55]);
        }
        k.d.przyciski = srodki;
        const off = (await k.page.locator('#sheet .choices [data-act="event"][disabled]').count()) > 0;
        if (off) throw new Error('na karcie matki jakiś wybór jest niedostępny');
      }
    }
    await ustawKamereHaku(k, 1);
    const t0 = k.d.otwarta as number | undefined;
    const pr = k.d.przyciski as Punkt[] | undefined;
    if (t0 !== undefined && pr) {
      // kursor waha się: dobić, wpuścić, znów dobić
      const start: Punkt = [k.f.w * 0.86, k.f.h * 1.05];
      const p = trasa(k.t, [
        [t0 + 0.5, start],
        [t0 + 1.2, pr[0]],
        [t0 + 2.3, pr[0]],
        [t0 + 2.8, pr[1]],
        [t0 + 3.6, pr[1]],
        [t0 + 4.0, pr[0]],
      ]);
      k.nak.kursor = { x: p[0], y: p[1], a: miedzy(k.t, t0 + 0.5, t0 + 0.8), klik: 0 };
      if (k.t >= t0 + 0.5) await k.page.mouse.move(p[0], p[1]);
    }
    // ostatnie ułamki sekundy w czerń, cięcie do tytułu
    k.nak.czern = miedzy(k.t, 7.55, 7.8);
  },
  napisy: () => [
    // na telefonie: w marszu pod postaciami, przy karcie w przyciemnionej mapie nad nią
    { od: 0.15, do: 2.85, tekst: 'Her son’s been bitten.', tel: 68 },
    { od: 2.95, do: 5.3, tekst: 'She’s asking you to end it. Through the fence.', tel: 16 },
    { od: 5.4, do: 7.65, tekst: 'What would you do?', tel: 16 },
  ],
};

/** Kamera na matce z synem (zbliżenie): na komputerze postacie w prawej części ekranu, bo karta stoi z lewej (CSS ujęcia
    `promo-hak`), na telefonie pośrodku, nad napisem. */
async function ustawKamereHaku(k: Kontekst, waga: number) {
  const m = await k.page.evaluate(() => {
    const st = window.zm!.sim!.st;
    const g = (st.goscie ?? []).at(-1);
    const ps = g ? g.pawns.map((id) => st.pawns.find((q) => q.id === id)).filter((q) => !!q) : [];
    return ps.length
      ? [ps.reduce((a, p) => a + p.x, 0) / ps.length, ps.reduce((a, p) => a + p.y, 0) / ps.length]
      : null;
  });
  if (!m) return;
  const zoom = 3;
  const px = 32 * zoom;
  const dx = k.f.telefon ? 0 : -(k.f.w * 0.27) / px;
  const dy = k.f.telefon ? 0.4 : -(k.f.h * 0.04) / px;
  const cel: Punkt = [m[0] + dx, m[1] - 0.4 + dy];
  const kam = lerp((k.d.kam as Punkt) ?? cel, cel, waga);
  k.d.kam = kam;
  await kamera(k.page, kam[0], kam[1], zoom);
}

const tytul: Ujecie = {
  nazwa: 'tytul',
  sekundy: 2.6,
  adres: () => '?demo=przymorze&tryb=zombie&speed=0&lang=en&godzina=22.5&stado=14&cam=hq,1.4',
  plansza: () => '<div class="znak"></div>',
  przygotuj: async (k) => {
    await k.page.keyboard.press('Digit1');
  },
  klatka: async (k) => {
    k.nak.plansza = 1;
    k.nak.czern = 1 - miedzy(k.t, 0, 0.35);
    await k.page.evaluate(
      (s) => {
        const z = document.querySelector<HTMLElement>('#promo .pl .sign.big');
        if (z) z.style.scale = String(s);
      },
      1.08 - 0.08 * miedzy(k.t, 0, 2.6),
    );
  },
  napisy: () => [],
};

const adres: Ujecie = {
  nazwa: 'adres',
  sekundy: 4.6,
  start: true,
  adres: () => '?lang=en',
  przygotuj: async (k) => {
    k.d.pole = await srodek(k.page, '#addr');
    k.d.przycisk = await srodek(k.page, '#startForm button.go');
  },
  klatka: async (k) => {
    const pole = k.d.pole as Punkt;
    const przycisk = k.d.przycisk as Punkt;
    const start: Punkt = [k.f.w * 0.9, k.f.h * 0.95];
    const p = trasa(k.t, [
      [0.1, start],
      [0.6, [pole[0] - (k.f.telefon ? 40 : 120), pole[1] + 4]],
      [3.2, [pole[0] - (k.f.telefon ? 40 : 120), pole[1] + 4]],
      [3.7, przycisk],
    ]);
    k.nak.kursor = { x: p[0], y: p[1], a: miedzy(k.t, 0, 0.2), klik: puls(k.t, 0.65) || puls(k.t, 3.85) };
    await raz(k, 0.65, 'fokus', () => k.page.click('#addr'));
    // pisanie: około 13 znaków na sekundę od 0,8 s
    const ile = Math.floor(clamp((k.t - 0.8) * 13, 0, ADRES_DEMO.length));
    const jest = (k.d.wpisane as number) ?? 0;
    if (ile > jest) {
      await k.page.keyboard.insertText(ADRES_DEMO.slice(jest, ile));
      k.d.wpisane = ile;
    }
    if (k.t >= 0.6) await k.page.mouse.move(p[0], p[1]);
    k.nak.czern = 1 - miedzy(k.t, 0, 0.2);
  },
  napisy: () => [{ od: 0.2, do: 4.5, tekst: 'Type in your real address.' }],
};

/** Zjazd z lotu ptaka do siedziby, jak na starcie gry, ale od przybliżenia, które wypełnia kadr (całe osiedle przy
    najmniejszym przybliżeniu ma czarne pasy po bokach). */
const mapa: Ujecie = {
  nazwa: 'mapa',
  sekundy: 4.6,
  adres: () => '?demo=przymorze&lang=en&speed=0',
  przygotuj: async (k) => {
    const hq = await k.page.evaluate(() => {
      const core = window.zm!.sim!.st.pawns.filter((p) => p.kind === 'core');
      const v = window.zm!.view as unknown as { srodek: { x: number; y: number } };
      return {
        x: core.reduce((a, p) => a + p.x, 0) / core.length,
        y: core.reduce((a, p) => a + p.y, 0) / core.length,
        sx: v.srodek.x / 32,
        sy: v.srodek.y / 32,
      };
    });
    // świat ma 384 m po 32 px na metr; start nad środkiem świata (siedziba bywa przy krawędzi, a kadr nie może wyjść
    // poza mapę), przybliżenie wypełnia kadr z zapasem
    const z0 = (Math.max(k.f.w, k.f.h) / (384 * 32)) * 1.6;
    k.d.hq = hq;
    await kamera(k.page, hq.x, hq.y, 1.3);
    await gotowyWidok(k.page);
    await kamera(k.page, hq.sx, hq.sy, z0);
    await gotowyWidok(k.page);
  },
  klatka: async (k) => {
    const hq = k.d.hq as { x: number; y: number };
    await raz(k, 0.4, 'lot', () => k.page.evaluate(([x, y]) => window.zm!.fly(x, y, 1.3, 3500), [hq.x, hq.y] as const));
    await raz(k, 0, 'tempo', () => k.page.keyboard.press('Digit1'));
  },
  napisy: () => [{ od: 0.15, do: 4.5, tekst: 'The game builds your estate from OpenStreetMap.' }],
};

/** Polecenie jak w RimWorldzie: zbliżenie na kuchnię i klik w osobę, przelot do suchego drzewa, prawy klik i „Chop down the
    tree”, potem kamera idzie za tą osobą. */
const zarzad: Ujecie = {
  nazwa: 'zarzad',
  sekundy: 6.6,
  adres: () => '?demo=przymorze&lang=en&speed=0',
  przygotuj: async (k) => {
    const o = await k.page.evaluate(() => {
      const st = window.zm!.sim!.st;
      const w = window.zm!.sim!.w;
      const p = st.pawns.find((q) => q.kind === 'core')!;
      const d = w.trees[w.dryTree];
      return { p: [p.x, p.y] as [number, number], d: [d.x, d.y] as [number, number], id: p.id };
    });
    k.d.o = o;
    k.d.zoom = k.f.telefon ? 1.9 : 1.9;
    // najpierw widok przy drzewie (kawałki mapy gotowe na przelot), potem kuchnia
    await kamera(k.page, o.d[0], o.d[1] + 1.5, k.d.zoom as number);
    await gotowyWidok(k.page);
    await kamera(k.page, o.p[0], o.p[1] - 0.5, k.d.zoom as number);
    await gotowyWidok(k.page);
    // pionek stoi środkiem kafelka na (x, y), sylwetka sięga w górę
    k.d.osoba = await ekran(k.page, o.p[0], o.p[1] - 0.4);
  },
  klatka: async (k) => {
    const o = k.d.o as { p: Punkt; d: Punkt; id: number };
    const zoom = k.d.zoom as number;
    const osoba = k.d.osoba as Punkt;
    // `zm.fly` rusza po 500 ms (domyślne `wait` w flyTo) i leci 900 ms: od 1,35 do 2,25 s
    await raz(k, 0.85, 'przelot', () =>
      k.page.evaluate(([x, y, z]) => window.zm!.fly(x, y, z, 900), [o.d[0], o.d[1] + 1.5, zoom] as const),
    );
    // pień po przelocie: kamera stoi 1,5 kafelka pod nim
    const drzewo: Punkt = [k.f.w / 2, k.f.h / 2 - 1.5 * 32 * zoom];
    if (k.t >= 2.6 && !k.d.menu) k.d.menu = await srodek(k.page, '#ctx button:has-text("Chop down")');
    const menu = (k.d.menu as Punkt) ?? drzewo;
    const p = trasa(k.t, [
      [0.15, [k.f.w * 0.85, k.f.h * 0.92]],
      [0.65, osoba],
      [0.95, osoba],
      [2.3, drzewo],
      [2.6, drzewo],
      [3.0, menu],
    ]);
    k.nak.kursor = {
      x: p[0],
      y: p[1],
      a: miedzy(k.t, 0.05, 0.25) * (1 - miedzy(k.t, 3.6, 3.9)),
      klik: puls(k.t, 0.75) || puls(k.t, 2.45) || puls(k.t, 3.1),
    };
    if (k.t >= 0.15 && k.t < 3.6) await k.page.mouse.move(p[0], p[1]);
    await raz(k, 0.75, 'zaznacz', () => k.page.mouse.click(osoba[0], osoba[1]));
    await raz(k, 2.45, 'menu', () => k.page.mouse.click(drzewo[0], drzewo[1], { button: 'right' }));
    await raz(k, 3.1, 'scinaj', () => k.page.click('#ctx button:has-text("Chop down")'));
    await raz(k, 3.3, 'tempo', () => k.page.keyboard.press('Digit3'));
    if (k.t >= 3.3) {
      // kamera za osobą, która idzie do drzewa
      const ja = await k.page.evaluate((id) => {
        const q = window.zm!.sim!.st.pawns.find((p) => p.id === id)!;
        return [q.x, q.y] as [number, number];
      }, o.id);
      const cel: Punkt = [(ja[0] + o.d[0]) / 2, Math.max((ja[1] + o.d[1]) / 2, o.d[1] + 1)];
      const kam = lerp((k.d.kam as Punkt) ?? [o.d[0], o.d[1] + 1.5], cel, 0.05);
      k.d.kam = kam;
      await kamera(k.page, kam[0], kam[1], zoom);
    }
  },
  napisy: () => [
    { od: 0.15, do: 3.2, tekst: '2051. An AI-made bacterium ate the world’s copper.' },
    { od: 3.3, do: 6.5, tekst: 'Your housing co-op survived. You’re the board.' },
  ],
};

const uchwala: Ujecie = {
  nazwa: 'uchwala',
  sekundy: 3.5,
  adres: () => '?demo=przymorze&lang=en&speed=0&godzina=19.5&cam=hq,1.3',
  przygotuj: async (k) => {
    const p = await k.page.evaluate(() => window.zm!.govTick());
    if (p !== 'uchwala') throw new Error(`o 19:30 zamiast uchwały: ${p}`);
    await gotowyWidok(k.page);
    const b = (await k.page.locator('#sheet [data-act="law"]').nth(1).boundingBox())!;
    k.d.kociol = [b.x + b.width / 2, b.y + b.height / 2];
    k.d.warty = await srodek(k.page, '#sheet [data-act="law"][data-arg="u_warty"]');
  },
  klatka: async (k) => {
    const warty = k.d.warty as Punkt;
    // na telefonie napis leży na wspólnym kotle, więc palec idzie od razu do wart
    const kociol = k.f.telefon ? warty : (k.d.kociol as Punkt);
    const p = trasa(k.t, [
      [0.2, [k.f.w * 0.9, k.f.h * 0.95]],
      [0.9, kociol],
      [1.9, kociol],
      [2.5, warty],
    ]);
    k.nak.kursor = { x: p[0], y: p[1], a: miedzy(k.t, 0.1, 0.3), klik: puls(k.t, 2.75) };
    if (k.t >= 0.2) await k.page.mouse.move(p[0], p[1]);
    await raz(k, 2.75, 'podpisz', () => k.page.click('#sheet [data-act="law"][data-arg="u_warty"]'));
  },
  napisy: () => [{ od: 0.15, do: 3.4, tekst: 'Pass resolutions. Someone always ends up angry.' }],
};

const ADRES_NOC = '?demo=przymorze&lang=en&speed=0&godzina=19.5&cam=hq,1.3';

/** od uchwały o 19:30 do karty nocy o 20:00 (warta na klatkach podpisana) */
async function doKartyNocy(page: Page) {
  const p = await page.evaluate(() => window.zm!.govTick());
  if (p !== 'uchwala') throw new Error(`o 19:30 zamiast uchwały: ${p}`);
  await page.click('#sheet [data-act="law"][data-arg="u_warty"]');
  const q = await page.evaluate(() => window.zm!.ff(31));
  if (q !== 'karta') throw new Error(`o 20:00 zamiast karty nocy: ${q}`);
}

const kartaNocy: Ujecie = {
  nazwa: 'karta-nocy',
  sekundy: 3.0,
  adres: () => ADRES_NOC,
  przygotuj: async (k) => {
    await doKartyNocy(k.page);
    await gotowyWidok(k.page);
    k.d.start = await srodek(k.page, '#sheet [data-act="night-go"]');
  },
  klatka: async (k) => {
    const start = k.d.start as Punkt;
    const p = trasa(k.t, [
      [0.3, [k.f.w * 0.55, k.f.h * 0.98]],
      [1.3, start],
    ]);
    k.nak.kursor = { x: p[0], y: p[1], a: miedzy(k.t, 0.2, 0.4), klik: puls(k.t, 1.9) };
    if (k.t >= 0.3) await k.page.mouse.move(p[0], p[1]);
  },
  napisy: () => [{ od: 0.15, do: 2.95, tekst: 'At 20:00 you decide who keeps watch.' }],
};

/** przewija grę po 20 ticków (odpowiadając na okna zarządu), aż warunek w stronie będzie prawdziwy */
async function doWarunku(page: Page, warunek: (a: number) => boolean, arg: number, co: string, limit = 400) {
  for (let g = 0; g < limit; g++) {
    if (await page.evaluate(warunek, arg)) return;
    const p = await ffTicki(page, 20);
    if (p) await odpowiedz(page, p);
  }
  throw new Error(`nie doczekałem się w grze: ${co}`);
}

/** Szabrownicy przy bramie w świetle lampy warty (jak zrzut m1-napad-w-swietle): nagranie od chwili, gdy są blisko. */
const napad: Ujecie = {
  nazwa: 'napad',
  sekundy: 4.6,
  // zmierzch: w nocy poza lampą szabrowników prawie nie widać
  adres: () => '?demo=przymorze&lang=en&speed=0&godzina=18.6&cam=hq,1.3',
  przygotuj: async (k) => {
    // napad przy bramie i jeden z zarządu na warcie z lampą
    const id = await k.page.evaluate(() => {
      const zm = window.zm!;
      const st = zm.sim!.st;
      const core = st.pawns.find((p) => p.kind === 'core' && !p.away)!;
      zm.sim!.push({ t: 'raid', ids: [], at: st.tick + 200, post: 'brama' });
      zm.sim!.push({ t: 'guard', ids: [core.id], post: 'brama' });
      return core.id;
    });
    k.d.id = id;
    await doWarunku(
      k.page,
      (id) => {
        const st = window.zm!.sim!.st;
        const g = st.pawns.find((p) => p.id === id)!;
        return st.pawns.some((p) => p.kind === 'szabrownik' && Math.hypot(p.x - g.x, p.y - g.y) < 10);
      },
      id,
      'szabrownicy przy warcie',
    );
    await ustawKamereNapadu(k, 1);
    await gotowyWidok(k.page);
  },
  klatka: async (k) => {
    await raz(k, 0, 'tempo', () => k.page.keyboard.press('Digit1'));
    await ustawKamereNapadu(k, 0.05);
  },
  napisy: () => [{ od: 0.15, do: 4.5, tekst: 'Normal mode: cold, hunger and looters.' }],
};

/** kamera między wartą a szabrownikami */
async function ustawKamereNapadu(k: Kontekst, waga: number) {
  const c = await k.page.evaluate((id) => {
    const st = window.zm!.sim!.st;
    const g = st.pawns.find((p) => p.id === id)!;
    const all = [g, g, ...st.pawns.filter((p) => p.kind === 'szabrownik')];
    return [all.reduce((a, p) => a + p.x, 0) / all.length, all.reduce((a, p) => a + p.y, 0) / all.length] as Punkt;
  }, k.d.id as number);
  const cel: Punkt = [c[0], c[1] - 0.5];
  const kam = lerp((k.d.kam as Punkt) ?? cel, cel, waga);
  k.d.kam = kam;
  await kamera(k.page, kam[0], kam[1], k.f.telefon ? 2 : 2.4);
}

/** Zmierzch w trybie zombie (szwendacze widać jako szare sylwetki): stado napiera na siatkę, warta z dzidami bije przez
    siatkę. Nagranie od pierwszego ciosu. */
const zombie: Ujecie = {
  nazwa: 'zombie',
  sekundy: 6.4,
  adres: () => '?demo=przymorze&tryb=zombie&speed=0&lang=en&godzina=18.7&stado=24&cam=hq,1',
  przygotuj: async (k) => {
    await k.page.evaluate(() => {
      const sim = window.zm!.sim!;
      const core = sim.st.pawns.filter((p) => p.kind === 'core');
      for (const p of core) p.weapon = 'dzida';
      sim.push({ t: 'alarm', ids: core.map((p) => p.id) });
    });
    await doWarunku(
      k.page,
      () => {
        const st = window.zm!.sim!.st;
        const napor = st.pawns.filter((p) => p.kind === 'zombie' && p.job?.phase === 2).length;
        return napor >= 5 && !!st.fx?.some((f) => f.t === 'cios' && st.tick - f.tick < 20);
      },
      0,
      'ciosy przy siatce',
    );
    // chwilę przed ciosem, żeby zamach był w kadrze
    await ustawKamereZombie(k, 1);
    await gotowyWidok(k.page);
  },
  klatka: async (k) => {
    await raz(k, 0, 'tempo', () => k.page.keyboard.press('Digit1'));
    await ustawKamereZombie(k, 0.04);
  },
  napisy: () => [
    { od: 0.15, do: 3.1, tekst: 'Zombie mode: a herd at the fence.' },
    { od: 3.2, do: 6.3, tekst: 'And it’s bigger every night.' },
  ],
};

/** kamera na warcie i szwendaczach napierających najbliżej niej (inne miejsca naporu ciągnęłyby średnią w bok) */
async function ustawKamereZombie(k: Kontekst, waga: number) {
  const c = await k.page.evaluate(() => {
    const st = window.zm!.sim!.st;
    const warta = st.pawns.filter((p) => p.kind === 'core' && p.job?.t === 'guard');
    const sr = (ps: { x: number; y: number }[]) =>
      [ps.reduce((a, p) => a + p.x, 0) / ps.length, ps.reduce((a, p) => a + p.y, 0) / ps.length] as const;
    const [wx, wy] = warta.length ? sr(warta) : sr(st.pawns.filter((p) => p.kind === 'zombie'));
    const blisko = st.pawns.filter((p) => p.kind === 'zombie' && Math.hypot(p.x - wx, p.y - wy) < 9);
    return sr([...warta, ...blisko]) as unknown as [number, number];
  });
  // akcja nad napisem: kamera trochę niżej niż środek walki
  const cel: Punkt = [c[0], c[1] + (k.f.telefon ? 0.5 : 1.5)];
  const kam = lerp((k.d.kam as Punkt) ?? cel, cel, waga);
  k.d.kam = kam;
  await kamera(k.page, kam[0], kam[1], k.f.telefon ? 2 : 2.3);
}

const koniec: Ujecie = {
  nazwa: 'koniec',
  sekundy: 5.4,
  adres: () => '?demo=przymorze&lang=en&speed=0&godzina=18.6&cam=hq,1.2',
  plansza: () =>
    `<div class="znak"></div><div class="linia">Try it on your own address.</div><div class="url">${ADRES_GRY}</div>` +
    '<div class="male">Free · runs in your browser and on your phone · English and Polish</div>' +
    '<div class="atrybucja">Map data © OpenStreetMap contributors · tiles OpenFreeMap, OpenMapTiles</div>',
  przygotuj: async (k) => {
    await k.page.keyboard.press('Digit1');
  },
  klatka: async (k) => {
    k.nak.plansza = miedzy(k.t, 0, 0.4);
    k.nak.czern = miedzy(k.t, 5.0, 5.4);
  },
  napisy: () => [],
};

const UJECIA: Ujecie[] = [hak, tytul, adres, mapa, zarzad, uchwala, kartaNocy, napad, zombie, koniec];

/* ---------- nagrywanie ---------- */

async function nagraj(s: Session, u: Ujecie, f: Format, podglad: boolean): Promise<string> {
  const ctx = await s.browser.newContext({ viewport: { width: f.w, height: f.h }, deviceScaleFactor: f.dsf });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`  [${u.nazwa}] błąd strony: ${e.message}`));
  await zegar(page);
  await page.goto(s.base + u.adres(f));
  if (u.start) {
    await pompuj(page, () => document.fonts.status === 'loaded' && !!document.querySelector('#addr'), 'karta startowa');
    await page.clock.runFor(200);
  } else await gotowaGra(page);
  await wstawNakladke(page, f, u.plansza?.(f) ?? '');
  await page.evaluate((n) => document.body.classList.add(`promo-${n}`), u.nazwa);
  const k: Kontekst = {
    s,
    page,
    f,
    t: 0,
    i: 0,
    d: {},
    zrobione: new Set(),
    nak: { napis: null, kursor: null, czern: 0, plansza: 0 },
  };
  await u.przygotuj?.(k);
  if (!u.start) await gotowyWidok(page);
  const dir = path.join(OUT, f.id, u.nazwa);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const napisy = u.napisy(f);
  const n = Math.round(u.sekundy * FPS);
  for (let i = 0; i < n; i++) {
    k.t = i / FPS;
    k.i = i;
    k.nak = { napis: null, kursor: null, czern: 0, plansza: 0 };
    await u.klatka?.(k);
    if (f.telefon && k.nak.kursor) {
      // palec widać tylko chwilę po tym, jak stanął nad celem (zaraz stuknie), i przy samym stuknięciu; w drodze i dłużej
      // w miejscu (np. przy pisaniu adresu) go nie ma
      const [px, py] = (k.d.palecXY as Punkt) ?? [k.nak.kursor.x, k.nak.kursor.y];
      const stoi = Math.hypot(k.nak.kursor.x - px, k.nak.kursor.y - py) < 0.5;
      k.d.stoi = stoi ? ((k.d.stoi as number) ?? 0) + 1 : 0;
      const widac = (stoi && (k.d.stoi as number) < 0.6 * FPS) || k.nak.kursor.klik > 0 ? 1 : 0;
      k.d.palec = ((k.d.palec as number) ?? 0) + (widac - ((k.d.palec as number) ?? 0)) * 0.35;
      k.d.palecXY = [k.nak.kursor.x, k.nak.kursor.y];
      k.nak.kursor.a *= k.d.palec as number;
    }
    const nap = napisy.find((x) => k.t >= x.od && k.t < x.do);
    k.nak.napis = nap
      ? { tekst: nap.tekst, a: okno(k.t, nap.od, nap.do), gora: f.telefon ? nap.tel : undefined }
      : null;
    await ustawNakladke(page, k.nak);
    // 1000/30 ms: dwa razy 33 i raz 34
    await page.clock.runFor(i % 3 === 2 ? 34 : 33);
    if (!podglad || i % 6 === 0)
      await page.screenshot({ path: path.join(dir, `${String(i).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 93 });
  }
  await ctx.close();
  return dir;
}

function ffmpeg(args: string[]) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
}

/** ujęcie z klatek do mp4 (H.264, 30 kl/s) */
function zakoduj(dir: string): string {
  const mp4 = `${dir}.mp4`;
  ffmpeg([
    '-framerate',
    String(FPS),
    '-pattern_type',
    'glob',
    '-i',
    path.join(dir, '*.jpg'),
    '-c:v',
    'libx264',
    '-preset',
    'slow',
    '-crf',
    '18',
    // zrzuty JPEG mają pełny zakres jasności; wideo w serwisach oczekuje zakresu telewizyjnego BT.709
    '-vf',
    'scale=in_range=pc:out_range=tv,format=yuv420p',
    '-color_range',
    'tv',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-movflags',
    '+faststart',
    mp4,
  ]);
  return mp4;
}

/** arkusz podglądu: co szósta klatka (co 0,2 s) w siatce */
function arkusz(dir: string, f: Format): string {
  const png = `${dir}-arkusz.jpg`;
  const kol = f.telefon ? 8 : 5;
  const ile = fs.readdirSync(dir).length;
  ffmpeg([
    '-pattern_type',
    'glob',
    '-i',
    path.join(dir, '*.jpg'),
    '-vf',
    `scale=${f.telefon ? 270 : 480}:-1,tile=${kol}x${Math.ceil(ile / kol)}`,
    '-frames:v',
    '1',
    '-q:v',
    '3',
    png,
  ]);
  return png;
}

const srtCzas = (s: number) => {
  const ms = Math.round(s * 1000);
  const p = (n: number, d = 2) => String(n).padStart(d, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** napisy całego filmu w .srt (ten sam czas w obu formatach) */
function srt(f: Format): string {
  let t0 = 0;
  const wpisy: string[] = [];
  for (const u of UJECIA) {
    for (const n of u.napisy(f)) wpisy.push(`${srtCzas(t0 + n.od)} --> ${srtCzas(t0 + n.do)}\n${n.tekst}`);
    t0 += Math.round(u.sekundy * FPS) / FPS;
  }
  wpisy.push(`${srtCzas(t0 - 5.0)} --> ${srtCzas(t0 - 0.2)}\nTry it on your own address: ${ADRES_GRY}`);
  return `${wpisy.map((w, i) => `${i + 1}\n${w}`).join('\n\n')}\n`;
}

/** cały film z nagranych ujęć: sklejenie bez przekodowania obrazu, cicha ścieżka dźwięku dla serwisów, które jej wymagają */
function sklej(f: Format): string {
  const lista = path.join(OUT, f.id, 'lista.txt');
  fs.writeFileSync(lista, UJECIA.map((u) => `file '${path.join(OUT, f.id, `${u.nazwa}.mp4`)}'`).join('\n'));
  const film = path.join(OUT, `za-murem-promo-${f.id}.mp4`);
  ffmpeg([
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    lista,
    '-f',
    'lavfi',
    '-i',
    'anullsrc=r=48000:cl=stereo',
    '-shortest',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '96k',
    '-movflags',
    '+faststart',
    film,
  ]);
  return film;
}

const argv = process.argv.slice(2);
const formaty = argv.filter((a) => a in FORMATY).map((a) => FORMATY[a as FormatId]);
const tylko = argv.find((a) => a.startsWith('--tylko='))?.slice(8);
const podglad = argv.includes('--podglad');
const tylkoSklej = argv.includes('--sklej');
const lista = formaty.length ? formaty : Object.values(FORMATY);

if (!tylkoSklej) {
  const s = await openSession();
  try {
    for (const f of lista)
      for (const u of UJECIA) {
        if (tylko && !u.nazwa.includes(tylko)) continue;
        const t = performance.now();
        const dir = await nagraj(s, u, f, podglad);
        const wynik = podglad ? arkusz(dir, f) : zakoduj(dir);
        console.log(
          `${f.id} ${u.nazwa}: ${((performance.now() - t) / 1000).toFixed(0)} s → ${path.relative(process.cwd(), wynik)}`,
        );
      }
  } finally {
    await s.close();
  }
}
if (!podglad && !tylko) {
  for (const f of lista) console.log(`film ${f.id}: ${path.relative(process.cwd(), sklej(f))}`);
  const plik = path.join(OUT, 'za-murem-promo.srt');
  fs.writeFileSync(plik, srt(FORMATY['16x9']));
  console.log(`napisy: ${path.relative(process.cwd(), plik)}`);
}
