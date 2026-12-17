# Extractor de Anvil · Clan Hispanos

App de Windows para que cualquier veterano del clan actualice los datos de la calculadora de
[clanhispanos.com](https://clanhispanos.com) después de un parche del juego.

Lee los archivos de Anvil Empires instalados (items, estaciones, recetas e iconos), genera el
`calculator.zip` y lo sube a la web. **No se aplica nada**: los datos quedan pendientes hasta que un
oficial los revisa en `/admin → Clan Settings → Importar datos de la WIKI → Calcular diferencias`.
Solo lee archivos: no modifica el juego y no hace falta tenerlo abierto.

## Uso

1. Descarga `ExtractorAnvil.exe` y ponlo en una carpeta propia (por ejemplo `Escritorio\Extractor Anvil`).
2. Doble clic. Windows puede avisar de que la app no está firmada: *Más información → Ejecutar de todas formas*.
3. La primera vez se abre el navegador para iniciar sesión con Discord. La sesión dura 7 días.
4. Al terminar, la ventana enseña qué ha cambiado y se queda abierta hasta pulsar Enter.

Hace falta tener el rango **veterano o superior** en el Discord del clan.

Junto al `.exe` se crea la carpeta `Extractor Anvil - datos`:

| Archivo | Qué es |
|---|---|
| `salida/calculator.zip` | Lo que se sube a la web |
| `salida/CAMBIOS.md` | Qué ha cambiado respecto a la extracción anterior |
| `ultima-extraccion.json` | Referencia para la siguiente comparación |
| `sesion.json` | Tu sesión de la web. **No la compartas** |

Si no encuentra el juego en Steam, pide la carpeta de instalación. También se puede lanzar desde una
terminal: `ExtractorAnvil.exe --game "D:\Steam\steamapps\common\Anvil Empires"` o `--no-upload` para
generar solo el ZIP.

## Desarrollo

Necesita Node 25.5 o superior (para `node --build-sea`).

```bash
npm install
npm start            # ejecuta el extractor con node (datos en ./datos)
npm run typecheck
npm run build        # genera dist/ExtractorAnvil.exe (lleva Node dentro, ~100 MB)
```

Cuando el juego cambia el formato de sus datos, el extractor avisa ("el juego ha cambiado el formato")
y hay que actualizar `src/schemas.ts` y publicar un `.exe` nuevo. El código del extractor es una copia de
`tools/anvil-extractor` del repo de la web: los arreglos de lectura del juego hay que llevarlos a los dos.

En la web, la subida es `POST /api/wiki/upload` (sesión de veterano o más) y el login de la app es
`GET /api/auth/app`. El aviso en Discord lo publica la web con `EXTRACTOR_DISCORD_WEBHOOK`.
