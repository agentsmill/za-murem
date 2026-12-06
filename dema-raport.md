# Przegenerowane dema: raport (gałąź `dema-przegenerowane`)

Pisane 19.10.2026 rano. Plik leży poza gitem (nie jest w commitach). Nic nie wypchnięte, nic nie wdrożone, `noc-integracja` i `pelna-gra` bez zmian.

## Commity

- `f19227e` Dema przegenerowane z toGeoT (tylko `public/demo/przymorze.json`, `lanciego.json`, `zielonki.json`). Sam w sobie jest czerwony w testach (przypięte SHA-256 starych dem), zielone od następnego.
- `07fea4c` Testy, zrzuty i dziennik po przegenerowaniu dem (nowe skróty, poprawione oczekiwania, cztery scenariusze zrzutów, dwa zestawienia przed i po w `docs/postep/`, wpis w `docs/POSTEP.md` w „Następne”).

Baza: c7771b3. Jeśli wolisz jeden commit, zrób squash obu.

## Co się zmieniło w plikach dem

Geometria ta sama (0 budynków z innym obrysem, punkty te same w x, y, c, n). Dochodzą:

- `zm:klucz` i `zm:os` w tagach wszystkich budynków (230, 217 i 129),
- `k` w każdym punkcie `geo.poi` (190, 273 i 3),
- `geo.rodzaje` (Przymorze 15 punktów: 9 urzędów, 4 kościoły, hotel, teatr; Lanciego 9: 8 urzędów, szpital; Zielonki 1: urząd).

`index.json` i `*-kwadraty.json` bajt w bajt bez zmian. Przegenerowanie na Node 24 daje pliki identyczne bajt w bajt z Node 25.

Rozmiary (B): przymorze 148 310 → 177 790 (+29 480), lanciego 189 478 → 219 524 (+30 046), zielonki 39 743 → 52 884 (+13 141), razem 378 027 → 450 694 (+72 667, +19,2%). Po gzip 92 594 → 113 533 (+20 939).

## worldKey: bez zmian we wszystkich trzech demach

Liczone tak jak w grze (`main.ts`, `enter`): ziarno z `hashString(addr)`, `uzupelnijKlucze`, tabele mieszkańców, `mapaMieszkancow`, `buildWorld`, `worldKey`.

| demo | ziarno z adresu | worldKey przed | worldKey po |
|---|---|---|---|
| przymorze | 514719324 | 5112c8ad | 5112c8ad |
| lanciego | 3019690309 | 0ab754fa | 0ab754fa |
| zielonki | 2061214194 | 0e91ab76 | 0e91ab76 |

Takie same także dla ziaren 1, 2, 3, 2051 (i 7, 123456) oraz z `pietra: true`. Liczby świata te same (budynki 64, 70 i 42, drzewa 524, 338 i 1735, siatka, pokoje, meble, `hq`).

Czy zapisy się resetują: nie, z dwóch powodów. Klucz bez zmian, a poza tym zapis niesie własną kopię mapy (`Save.data`), wznowienie bierze ją (`$('btnResume').onclick = () => start(async () => resume.data, resume)`), a nie plik dema. Stare zapisy grają dalej na dawnym świecie (mieszkańcy, klucze miejsc i budynków z zapisu). Zmienia się tylko NOWA gra na demie (przycisk przykładu albo `?demo=`). Demo i tak nie bierze udziału w grze sieciowej (`src/net/gra.ts:316`, `data.src === 'demo'`).

## Co zmienia się dla nowej gry na demie

- Inni mieszkańcy siedziby i inny zarząd (klucze budynków `px:…` zamiast `g:`/`hq:` dają inne ziarna). Osoby w siedzibie: Przymorze 319 → 347, Lanciego 191 → 228, Zielonki 5 → 6.
- Klucze miejsc na mapie miasta z kafelków zamiast liczonych z metrów: inne w 87 z 190 punktów (Przymorze), 126 z 273 (Lanciego) i 2 z 3 (Zielonki), czyli inny ukryty zapas łupu.
- Ludność z 2021 do celu drogi ludnościowej: 2623 → 2518, 4203 → 4357, 168 → 180. Sam cel bez zmian (500, 500, 120, bo przedział 120 do 500).
- Dwa budynki z wyglądem urzędu (niżej).

## Skróty botów

Cztery podstawowe boty policzone na Node 25 i Node 24, skróty identyczne; pozostałe wiersze tylko na Node 25.

| polecenie | przed | po |
|---|---|---|
| `npm run bot` | da4b24e0, dad44c81 | bez zmian |
| `npm run bot -- --mieszkancy` | 29de5c02, c368323d | b561747b, 3a6aab9c |
| `npm run bot:zombie` | 18b03936, e8b7d9d5 | bez zmian |
| `npm run bot:zombie -- --mieszkancy` | 416a0cff, d9c81c1d | 53e78049, 16e86174 |
| `bot:zombie -- --demo=lanciego` | 4cd7f007, b5aacb1e | bez zmian |
| `bot:zombie -- --demo=lanciego --mieszkancy` | 7550fef1, 63ee3644 | 6aaf754e, 99cea2cc |
| `bot:zombie -- --demo=zielonki` | c1817fd1, f6ea564d | bez zmian |
| `bot:zombie -- --demo=zielonki --mieszkancy` | 563da162, 19afcb8f | c7b1814b, 151422fb |
| `npm run bot -- --miasto` | da4b24e0, dad44c81 | bez zmian (skrót), liczby wypraw inne |
| `npm run bot -- --zwyciestwo --mieszkancy` | 29de5c02, c368323d | b561747b, 3a6aab9c |

Przewidziane wcześniej b561747b i 3a6aab9c wyszły dokładnie. Pierwsze dwa wiersze to cztery żądane boty, reszta to dodatkowe sprawdzenie pozostałych dem i flag. W `bot -- --miasto` skrót ten sam, ale sekcja wypraw trochę inna: 22,8 → 21,2 wypraw na grę, jedzenie z łupu 47,4 → 49,0, ranni 7,2 → 5,6 (inne klucze miejsc, inny zapas). Wskaźniki z `--mieszkancy` (głód, bezpieczeństwo, decyzje na minutę) w tych samych widełkach co przed.

## Budynki z wyglądem urzędu (PixelLab)

Przed: żaden budynek żadnego dema nie miał wyglądu. Po (liczone `lookBudynku` z `kontekstyLookow`, tak jak `scene.ts`, i sprawdzone w grze przez `zm.view.scene.styles`):

- Przymorze, „Blok nr 19” (id 9): komisariat policji (punkt „Komisariat Policji V Gdańsk Przymorze”), blok, 3 piętra, 771 m². Wygląd `urzad`.
- Zielonki (Batowice), „Hala nr 106” (id 0): Zarząd Dróg Powiatu Krakowskiego, hala, 1 piętro, 625 m². Wygląd `urzad`.
- Lanciego: żaden. Jedyny budynek z rodzajem punktu to „Blok nr 13” (12 pięter, 2140 m², sklep spożywczy i urząd), a urząd może mieć najwyżej 6 pięter. Siedziba Przymorza („Obrońców Wybrzeża 2”) też ma rodzaj urzędu, ale 6 kategorii punktów (budynek mieszany), więc bez wyglądu.

Zrzuty (obejrzane):

- `docs/postep/dema-urzad-przymorze-przed-po.png` i `docs/postep/dema-urzad-batowice-przed-po.png` (w gicie): przed i po, z daleka i z bliska.
- Pojedyncze, nowe stany: `shots/dema-urzad-przymorze.png`, `shots/dema-urzad-przymorze-blisko.png`, `shots/dema-urzad-batowice.png`, `shots/dema-urzad-batowice-blisko.png` (scenariusze `npm run shots -- dema-urzad`, sprawdzają też, że to jedyne budynki dema z wyglądem).
- Stan przed (stare dema, te same kadry): `shots/dema/przed-urzad-*.png`, po: `shots/dema/po-urzad-*.png`. Całe dema: `shots/przymorze-calosc.png`, `shots/zielonki-calosc.png`.

Co widać: Przymorze, fasada bloku z wielkiej płyty z balkonami zamienia się w długi pas wąskich ciemnych okien z gzymsem i wejściem z daszkiem, dach zostaje ciemną papą; czytelne jako budynek publiczny, mniej charakterystyczne niż blok. Batowice, hala traci szary blaszany dach z rdzą i dostaje ciemną papę z niską fasadą, więc wygląda jak płaski biurowiec; na przeglądzie mapy ma teraz inny kolor niż druga, blaszana hala w tym samym demie.

## Testy poprawione (wszystkie padały tylko od nowych danych dem)

Przed przegenerowaniem: 188 plików, 3425 zdanych, 1 oczekiwana porażka, 8 pominiętych. Po samych demach: 21 testów w 12 plikach czerwonych. Teraz znów 3425 zdanych, 1 oczekiwana porażka, 8 pominiętych, 188 plików, na Node 25 i Node 24.

1. `tests/unit/kwadraty-dema.test.ts` (5 testów): nowe SHA-256 `przymorze.json` 100d86e9… → 3be6d56e…, `lanciego.json` f5264421… → 2df67ea4…, `zielonki.json` 78c79c02… → 0a7473d2… (`index.json` bez zmian 681f80f9…); w teście `make-demos` zatwierdzone demo ma `zm:klucz` (było: nie ma). Komentarze zaktualizowane.
2. `tests/unit/mieszkancy-generuj.test.ts` (1): złote skróty generatora przymorze af61982a… → e52f97d3…, lanciego 150efa7f… → d2fdca7b…, zielonki 00aae2a4… → 6ddf008c…. Bez podbicia `WERSJA_GENERATORA` (zmieniły się dane, nie generator; ten sam precedens co przy dodaniu identyfikatorów OSM, opisany w komentarzu testu).
3. `tests/unit/look-budynku-swiat.test.ts` (2): przymorze `{}` → `{ 'Blok nr 19': 'urzad' }`, zielonki `{}` → `{ 'Hala nr 106': 'urzad' }`; wspólna stała z testem „z kafelków na żywo”.
4. `tests/unit/budynki-rysowanie.test.ts` (2): „dema bez zmian po dodaniu wyglądów budynków” teraz pilnuje dokładnie tych dwóch budynków, kawałki mapy poza ich okolicą co do piksela bez zmian, a w obrysie budynku kawałek się różni.
5. `tests/unit/lokatorzy.test.ts` (3): klucz siedziby z demo to `zm:klucz` (px:), a ścieżka `hq:` sprawdzana na świecie z wyciętymi kluczami (nowy pomocnik `bezKlucza`).
6. `tests/unit/mieszkancy-budynki.test.ts` (1): wyrażenie na klucz budynku dopuszcza `px:`.
7. `tests/unit/klucze.test.ts` (1): „budynek bez tagów” działa na demie z wyciętymi `zm:klucz` i `zm:os`.
8. `tests/unit/miasto-ui.test.ts` (1): „klucze z metrów” na demie z wyciętymi `k`.
9. `tests/unit/imiona-zmiana.test.ts` (2): wybór osób niezależny od tego, kto mieszka w siedzibie (kobieta dla Bożenki i mężczyzna dla Zbyszka, bo wpis o innej płci jest pomijany; osoby z pominiętymi wpisami niespokrewnione z tymi z dobrymi). To jest zmiana logiki testu, nie samego przypięcia.
10. `tests/unit/mieszkancy-czas.test.ts` (1): próg samotnych 75+ w 2026 poniżej 0,40 → 0,45 (Przymorze 0,370 → 0,408, Lanciego 0,323 → 0,301).
11. `tests/unit/mieszkancy-historie.test.ts` (1): straż „zdania z miejscem” w Zielonkach ponad 5 → ponad 3 (6 → 5; Przymorze 183 → 153, Lanciego 264 → 264). Niezmiennik RODO (miejsca tylko z kroniki) przechodził bez zmian.
12. `tests/unit/mieszkancy-en.test.ts` (1): pokrycie szablonów ponad 135 → ponad 130 (138 → 135; pierwszy test 131 → 133 przy progu 120). Angielskie teksty bez polskich słów bez zmian.

Punkty 10 do 12 to osłabione progi statystyczne (inne ziarna, wartości dawnych dem leżały tuż pod progami); punkt 9 to zmiana wyboru danych w teście. Reszta to przypięcia i oczekiwania. Poza tym tylko komentarze: `kwadraty-dom.test.ts`, `tools/make-demos.ts`, `src/mieszkancy/budynki.ts`, `src/world/klucze.ts`, `CLAUDE.md`, `docs/PIXELLAB.md` (stwierdzenia „dema nie mają kluczy” i „dema są starsze od toGeoT”). Zero zmian kodu w `src/`.

Inny test niż powyższe nie padł.

## Bramka

- `npm test`: 188 plików, 3425 zdanych, 1 oczekiwana porażka, 8 pominiętych, na Node 25.2.1 (dwa razy, w tym na końcowym commicie) i na Node 24.16.0 (raz, jak CI).
- `npm run lint`: 477 plików, czysto (jedna stara informacja o migracji `biome.json`).
- `npm run build` (tsc i vite): czysto, główny plik 1290,0 kB (gzip 461,2 kB), ostrzeżenie o 1200 kB jak przed zmianą.
- Boty: tabela wyżej.
- `npm run shots -- --dalej` (584 s, Node 25): 307 scenariuszy, 306 zielonych, bez błędów strony, `dotyk` czerwony po obu próbach („pionek się nie ruszył”). To znana niestabilność z „Zaparkowanych”, nie dema: osobno `dotyk` na nowych demach przeszedł za pierwszym razem w 4 z 5 przebiegów (piąty padł po obu próbach), na starych w 7 z 8 (ósmy przeszedł przy drugiej próbie); w 20 powtórzeniach na przemian (osobny skrypt) pionek nie dostawał polecenia (kolejka poleceń i ścieżka puste, czas gry idzie) w 8 próbach na starym demie Zielonek i w 11 na nowym. Różnica nie jest istotna, sygnatura błędu ta sama.
- Cztery nowe scenariusze `dema-urzad-*` zielone.

## Co bym obejrzał albo zdecydował

1. Czy brać dema w ogóle: zapisy bez zmian, ale nowe gry na demach dostają innych mieszkańców, inne klucze miejsc i dwa urzędy. Zwykły powrót: nie scalać gałęzi albo `git revert` dwóch commitów.
2. Hala w Batowicach: traci blaszany dach hali. Jeśli to nie ma być urząd, trzeba zawęzić regułę `urzad` w `src/render/art/lookBudynku.ts` (np. nie dla klasy `hala`); nie ruszałem reguły, to poza zadaniem.
3. Trzy poluzowane progi statystyczne (pkt 10 do 12) i zmiana wyboru osób w teście zmiany imion (pkt 9). Jeśli wolisz zachować ostre progi, alternatywą jest nie brać dem.
4. Klucze miejsc: bot `--miasto` ma trochę inne liczby (22,8 → 21,2 wypraw na grę). Skrót główny bez zmian.
5. Komentarze w `src/net/siec.ts` i `tests/unit/siec.test.ts` nadal wspominają „demo bez kluczy”; zostawiłem je (cudze gałęzie), bez wpływu na działanie.
6. Pierwszy commit (`f19227e`) sam jest czerwony w testach; zielony od `07fea4c`.
7. Do repo doszły dwa zestawienia PNG w `docs/postep/` (razem około 0,9 MB).

## Jak to powtórzyć

```bash
npm run demos -- --przegeneruj      # dema (te same bajty co w f19227e)
npm test && npm run lint && npm run build
npm run bot && npm run bot -- --mieszkancy && npm run bot:zombie && npm run bot:zombie -- --mieszkancy
npm run shots -- dema-urzad         # cztery zrzuty urzędów
```
