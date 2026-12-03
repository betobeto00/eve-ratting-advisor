# EVE Ratting Advisor

Asesor personal, local y de solo lectura para EVE Online. Entra con EVE SSO, lee tu
sistema, tu nave actual, el fit que llevas montado y las naves de tu hangar, y te dice
**qué anomalías de combate puedes rattear**, cuánto ISK pueden dejar por sitio y cuánto
tardarías aproximadamente.

No es un bot ni automatiza el juego: solo lee ESI y muestra recomendaciones. Tú sigues
eligiendo la anomalía en el probe scanner y volando.

## Qué hace

- **Nave actual**: usa los módulos montados que vienen en `/assets/` de ESI
  (`HiSlot0`, `MedSlot1`…) para estimar tanque, armas y calidad del fit.
- **Hangar**: puedes elegir cualquier nave del hangar. Si tiene un fitting guardado
  en el juego, usa el mejor que encuentre; si no, estima solo con el casco.
- **Sistema**: lee seguridad y región de tu ubicación actual e infiere la facción
  pirata habitual de esa región (Angel, Blood, Guristas, Sansha, Serpentis o Rogue Drones).
- **Recomendaciones**: filtra por seguridad (high/low/null) y facción, y ordena por
  compatibilidad con tu nave. Cada anomalía muestra:
  - ISK estimado por sitio (bounty + loot medio).
  - ISK/hora estimado.
  - Tiempo estimado por sitio.
  - Si puedes, vas justo o todavía no puedes.
  - Daño que pega y daño que conviene resistir.
- **Fits importados**: pega un EFT del portapapeles o sube el XML del juego. Se usa
  para estimar mejor las naves del hangar que no tengan un fitting guardado en ESI.
- **Sistemas cercanos**: recorre stargates de 3 a 5 saltos y muestra, para cada sistema,
  seguridad, facción y la mejor anomalía para tu nave. Puedes filtrar por saltos,
  seguridad (high/low/null) y facción pirata.
- **Sesiones de ratting**: empieza una sesión con la nave y la anomalía elegidas, marca
  cada tick de bounty (20 min) y termínala. Al cerrar, lee el wallet journal de esa
  ventana y calcula el ISK/h real de la sesión.
- **Calibración del catálogo**: compara el ISK/h real de tus sesiones con el estimado
  de cada anomalía y muestra un factor global, por anomalía, por sistema, por seguridad
  y su evolución sesión a sesión. Puedes aplicar el factor a todas las estimaciones
  (con un botón) o quitarlo para volver al catálogo base.
- **Comparador de naves**: cruza todas las naves del hangar y muestra la mejor anomalía
  compatible, el ISK/h estimado y el tiempo de cada una. Pulsa una fila para cambiar
  la nave seleccionada.
- **Calibración real**: lee el wallet journal de 30 días y calcula tu ISK/h real de
  ratting (bounties + ESS) para compararlo con la mejor recomendación.

## Puesta en marcha

Requisitos: **Node 22.18+**. No hace falta `npm install` para arrancar; Node ejecuta
TypeScript directamente.

1. Copia `.env.example` a `.env` y rellena `EVE_CLIENT_ID` y `EVE_CLIENT_SECRET`.
2. En https://developers.eveonline.com/applications, añade el callback:
   ```
   http://localhost:8899/callback
   ```
3. Activa estos scopes (todos de solo lectura):
   ```
   esi-skills.read_skills.v1
   esi-location.read_location.v1
   esi-location.read_ship_type.v1
   esi-location.read_online.v1
   esi-assets.read_assets.v1
   esi-fittings.read_fittings.v1
   esi-wallet.read_character_wallet.v1
   ```
4. Arranca:
   ```bash
   npm start
   ```
5. Abre http://localhost:8899, entra con EVE y elige la nave.

Si CCP devuelve `invalid_scope`, puedes entrar con el set mínimo desde
`/auth/login?core=1` (ubicación, nave y assets). Sin assets no se ven módulos ni hangar.

## Cómo se calcula el “poder”

No es una simulación de fitting (no calcula DPS/EHP exactos). Es una estimación
deliberadamente simple y transparente:

```
poder = poder del casco + bonus de la nave + calidad del fit
```

- El casco sale de su grupo (frigate, cruiser, HAC, battleship, marauder…).
- El bonus de nave reconoce hulls de ratting habituales (Gila, Ishtar, Rattlesnake,
  Vexor Navy Issue, Tengu, Loki…).
- La calidad del fit mira módulos T2/faction, módulos de tanque, prop, damage amps,
  rigs y drones.
- Cada anomalía tiene un `minPower` orientativo. Si tu poder lo supera, encaja; si
  estás cerca, “vas justo”; si no, aparece como objetivo a conseguir.

## Limitaciones importantes

- **ESI no expone las anomalías que han spawnado en un sistema.** La app te dice qué
  *tipos* pueden aparecer según seguridad y facción; las que hay ahora las ves tú en
  el probe scanner.
- **ESI no expone el fit actual con DPS/EHP.** Los módulos montados sí se leen de los
  assets; el rendimiento es una estimación por nombres de módulos, no una simulación.
- **El ISK es bruto y orientativo.** No incluye ESS, impuestos, el modificador de
  bounty del sistema ni drops raros. Las cifras se mueven con los parches.
- **La calibración es aproximada.** Cada entrada de `bounty_prizes` se toma como un
  tick de 20 minutos; el ESS se suma como ingreso, pero puede llegar con retraso y no
  se descuentan impuestos de corp ni pagos pendientes.
- **El ISK/h de una sesión puede tardar.** El journal de EVE no siempre refleja el
  último tick al instante; si terminas muy rápido, la sesión puede quedar con 0 ISK
  hasta que ESI actualice. El historial guarda la ventana para que puedas comparar.
- **El factor de calibración es una referencia.** Se calcula solo con sesiones que
  tengan movimientos de bounty/ESS en el journal y no modifica el catálogo
  automáticamente; sirve para que ajustes tus expectativas y para decidir si merece
  la pena afinar las plantillas de ISK/h.
- Los sistemas cercanos son los alcanzables por stargates; en wormholes/Pochven no hay
  ruta que recorrer y solo aparece el sistema actual. La búsqueda se limita a 60
  sistemas para no castigar la API.
- Si una nave del hangar no tiene fitting guardado ni EFT importado, la estimación es
  más basta.

## Desarrollo

```bash
npm install      # solo para typecheck
npm run check    # tsc --noEmit
npm test         # node --test (22 tests: catálogo, fits, journal, cercanos, sesiones, factor y calibración)
```

## Privacidad

- El servidor escucha solo en `127.0.0.1`.
- El refresh token se guarda cifrado AES-256-GCM en `data/auth.json` con `RATTING_KEY`
  (o `EVE_CLIENT_SECRET` si no defines la primera).
- `data/` y `.env` están en `.gitignore`.
- Las sesiones se guardan en `data/sessions.json`; no contienen tokens ni datos de
  terceros, solo nave, sistema, anomalía, horas y ticks.
- No hay LLM ni se envía nada a terceros.

## Donaciones

El botón **PayPal Donate** no está disponible para cuentas/organizaciones de
Venezuela: PayPal responde “Las donaciones no son compatibles en el país de esta
organización”. Ese enlace se quitó para no publicar uno roto.

Opciones investigadas para Venezuela (2026):

1. **PayPal.Me** — la ayuda oficial de PayPal Venezuela dice que está abierto a
   cuentas personales y de empresa; las cuentas business solo aceptan bienes y
   servicios. Es la sustitución más directa del botón Donate.
2. **Ko-fi + PayPal** — Ko-fi no cobra por crear la página y paga directo a tu
   PayPal; no necesitas Stripe. Útil si PayPal ya puede recibir pagos.
3. **Patreon + PayPal** — Patreon lista Venezuela entre los países con payout por
   PayPal. Tiene comisión de plataforma y está pensado para suscripciones.
4. **Binance Pay / USDT** — funciona entre fronteras, pero es cripto: hay volatilidad,
   comisiones de red y responsabilidad de custodiar la wallet. Solo si te sientes
   cómodo con eso.

No son viables para Venezuela: **Buy Me a Coffee** y **GitHub Sponsors**, porque
pagan con Stripe Connect y Venezuela no está en la lista de Stripe.

El enlace activo de este proyecto es Ko-fi:

```env
DONATE_URL=https://ko-fi.com/robertobohorquez
DONATE_LABEL=Invítame una cerveza
```

Para cambiar de plataforma basta editar esas dos variables en `.env` y reiniciar;
también sirve `https://paypal.me/TU_USUARIO` o `https://www.patreon.com/TU_USUARIO`.
Si `DONATE_URL` queda vacío, el pie no muestra ningún enlace. La cuenta PayPal del
proyecto es `bohorquez00@gmail.com`; conviene probar el enlace con una donación
pequeña antes de difundirlo.

¡Gracias! 🍺
