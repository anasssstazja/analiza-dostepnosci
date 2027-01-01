# Analiza dostępności — Poznań

Przeglądarkowa aplikacja urbanistyczno-architektoniczna do analizy dostępności pieszej i rowerowej na terenie Poznania. Oblicza rzeczywisty zasięg dojścia lub dojazdu po sieci ulic (OpenStreetMap / Overpass API) dla różnych profili użytkowników (dorosły, dziecko, senior, osoba niewidoma, rowerzysta) oraz wybranych przedziałów czasu (5, 10, 15 min) na podkładzie danych **BDOT10k** i **EGiB** (GUGiK).

## Struktura projektu

```text
analiza_dostepnosci/
├── analiza_dostepnosci.html  # główny plik aplikacji
├── css/
│   └── style.css       # style i układ interfejsu
├── js/
│   ├── config.js       # ustawienia profili użytkowników i granic mapy
│   ├── geo.js          # narzędzia geometryczne i siatka przestrzenna
│   ├── ui.js           # mapa Leaflet, panel zakładek, punkty i lista wyników
│   ├── routing.js      # pobieranie sieci OSM, pamięć podręczna, Dijkstra
│   ├── search.js       # wyszukiwanie adresów (UUG) i działek (ULDK)
│   ├── layers.js       # podkład BDOT10k oraz warstwy EGiB
│   └── export.js       # zapis/odczyt GeoJSON i eksport widoku do PDF
├── BDOT_pliki/         # przetworzone warstwy podkładu BDOT10k Poznania
└── EGiB_pliki/         # warstwy działek i budynków EGiB
```

## Jak uruchomić

1. Sklonuj lub pobierz repozytorium na dysk.
2. Otwórz folder projektu w **VS Code** i uruchom plik `analiza_dostepnosci/analiza_dostepnosci.html` przez rozszerzenie **Live Server** (prawy przycisk myszy na `analiza_dostepnosci.html` → *Open with Live Server*).
   - Uruchomienie przez lokalny serwer HTTP (np. Live Server) pozwala przeglądarce automatycznie wczytać lokalne warstwy `.shp` z folderu `EGiB_pliki/`.
   - Otwarcie `analiza_dostepnosci.html` bezpośrednio dwuklikiem z dysku również działa — podkład BDOT10k wczyta się lokalnie, a dla EGiB zadziała warstwa online KIEG GUGiK (lub ręczne wskazanie folderu w zakładce *Warstwy*).
