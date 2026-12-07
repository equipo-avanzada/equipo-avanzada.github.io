/**
 * AVANZADA · Santander Arena
 * 1) Recibe los registros de la app y los anota debajo del último nombre
 *    de la hoja "patentes", siempre en las mismas columnas.
 * 2) Busca una patente en toda la hoja y devuelve TODOS los registros
 *    que la tengan (aunque esté repetida con otro nombre u otro teléfono),
 *    más las patentes parecidas (1 letra distinta) por si hubo un error al tipear.
 *
 * Si algún día cambian las columnas, solo cambia las letras de aquí abajo.
 */
const CONFIG = {
  HOJA: 'patentes',     // nombre exacto de la pestaña
  // Columnas donde la app escribe los registros nuevos:
  COL_NOMBRE: 'L',
  COL_TELEFONO: 'M',
  COL_PATENTE: 'P',
  COL_EMPRESA: 'R',
  COL_FECHA: '',        // opcional: pon una letra (ej. 'S') si quieren fecha y hora
  COPIAR_COLORES: true, // copia los colores (amarillo/verde) de la fila de arriba

  // Los demás bloques de la hoja.
  // - Para GUARDAR: si el bloque de arriba (L-R) llega al final de la hoja, el registro
  //   se anota debajo del último nombre del primer bloque de esta lista que tenga espacio
  //   (en este orden). Si ninguno tiene espacio, se agregan filas al final de la hoja.
  // - Para BUSCAR: se revisan todos. Además se detectan solos leyendo los títulos
  //   (NOMBRE / TELÉFONO / PATENTE / EMPRESA), así que un bloque nuevo a la derecha
  //   no necesita tocar nada.
  // Si en un bloque el teléfono y la empresa están cambiados de lugar, se corrige solo.
  OTROS_GRUPOS: [
    { nombre: 'U',  telefono: 'V',  patente: 'W',  empresa: 'Y'  },
    { nombre: 'AB', telefono: 'AD', patente: 'AG', empresa: 'AI' },
    { nombre: 'A',  telefono: 'B',  patente: 'D',  empresa: 'F'  }
  ],

  // Pestañas donde buscar. Deja [] para buscar en TODAS las pestañas.
  HOJAS_BUSQUEDA: ['patentes'],
  MAX_RESULTADOS: 60,

  // Clave del equipo: la app la pide una vez en cada teléfono.
  // Sin ella nadie puede leer ni escribir la hoja aunque encuentre el link.
  // ¡Cámbiala por una propia! (no la subas a GitHub)
  CLAVE: 'CAMBIA_ESTA_CLAVE',

  // Clave de administrador: además de lo normal, puede EDITAR y BORRAR registros desde la app.
  // Debe ser distinta de la clave del equipo. (no la subas a GitHub)
  CLAVE_ADMIN: 'CAMBIA_ESTA_CLAVE_ADMIN'
};

/* ───────────────────────── ENTRADA ───────────────────────── */

// La app manda todo por POST:
//   { accion: 'agregar' | 'buscar' | 'indice' | 'verificar' | 'editar' | 'borrar', clave, ... }
// 'editar' y 'borrar' solo funcionan con la clave de administrador.
function doPost(e) {
  let d;
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return json({ ok: false, error: 'Datos inválidos' }); }

  const clave = String(d.clave || '');
  const esAdmin = !!CONFIG.CLAVE_ADMIN && clave === String(CONFIG.CLAVE_ADMIN);
  if (!esAdmin && clave !== String(CONFIG.CLAVE)) {
    return json({ ok: false, clave: true, error: 'Clave incorrecta' });
  }
  try {
    if (d.accion === 'verificar') return json({ ok: true, rol: esAdmin ? 'admin' : 'normal' });
    if (d.accion === 'editar' || d.accion === 'borrar') {
      if (!esAdmin) return json({ ok: false, error: 'Solo el administrador puede hacer esto' });
      return json(d.accion === 'editar' ? editar(d) : borrar(d));
    }
    if (d.accion === 'buscar') return json(buscar(d.patente));
    // La app se guarda esta lista para buscar al instante en el teléfono.
    if (d.accion === 'indice') return json({ ok: true, registros: leerIndice() });
    return json(agregar(d));
  } catch (err) {
    return json({ ok: false, error: String(err && err.message || err) });
  }
}

// Abrir el link /exec en el navegador muestra "Avanzada OK" (para probar que está publicado).
function doGet() {
  return ContentService.createTextOutput('Avanzada OK');
}

/* ───────────────────────── GUARDAR ───────────────────────── */

function agregar(d) {
  const nombre   = limpiar(d.nombre);
  const telefono = String(d.telefono || '').replace(/\D/g, '');
  const patente  = normPatente(d.patente);
  const empresa  = limpiar(d.empresa);
  if (!nombre || !telefono || !patente || !empresa) throw new Error('Faltan datos');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('La hoja está ocupada, intenta de nuevo');
  try {
    // Si la app reenvía el mismo registro (se cortó la señal justo después de guardar),
    // no lo anotamos dos veces.
    const cache = CacheService.getScriptCache();
    const id = d.id ? 'reg_' + String(d.id).slice(0, 60) : '';
    if (id) {
      const ya = cache.get(id);
      if (ya) return { ok: true, fila: Number(ya), repetido: true };
    }

    const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.HOJA);
    if (!hoja) throw new Error('No encuentro la pestaña "' + CONFIG.HOJA + '"');

    // 1) Si quedó un espacio vacío entremedio (por ejemplo, el administrador borró un registro),
    //    lo ocupamos primero. 2) Si no, el primer bloque que tenga espacio debajo de su último nombre.
    const principal = { nombre: CONFIG.COL_NOMBRE, telefono: CONFIG.COL_TELEFONO, patente: CONFIG.COL_PATENTE, empresa: CONFIG.COL_EMPRESA, fecha: CONFIG.COL_FECHA };
    const bloques = [principal].concat(CONFIG.OTROS_GRUPOS || []);
    const maxFilas = hoja.getMaxRows();
    let b = null, fila = 0;
    const hueco = buscarHueco(hoja, bloques);
    if (hueco) { b = hueco.b; fila = hueco.fila; }
    for (let i = 0; i < bloques.length && !b; i++) {
      const f = siguienteFila(hoja, bloques[i].nombre);
      if (f <= maxFilas) { b = bloques[i]; fila = f; }
    }
    if (!b) {
      // Ningún bloque tiene espacio: agregamos filas al final (copian el formato de la de arriba).
      b = principal; fila = siguienteFila(hoja, b.nombre);
      hoja.insertRowsAfter(maxFilas, fila - maxFilas + 20);
    }

    const cols = [b.nombre, b.telefono, b.patente, b.empresa, b.fecha || ''].filter(String).map(colNum);
    const desde = Math.min.apply(null, cols), hasta = Math.max.apply(null, cols);

    // Si en la fila de arriba el teléfono está en la columna de empresa (y al revés),
    // seguimos esa misma costumbre para que el bloque quede ordenado.
    // (Una sola lectura de la fila de arriba: cada lectura a la hoja cuesta tiempo.)
    let colTel = b.telefono, colEmp = b.empresa;
    if (fila > 1) {
      const arriba = hoja.getRange(fila - 1, desde, 1, hasta - desde + 1).getDisplayValues()[0];
      const telArriba = arriba[colNum(colTel) - desde], empArriba = arriba[colNum(colEmp) - desde];
      if (pareceTel(empArriba) && !pareceTel(telArriba)) { colTel = b.empresa; colEmp = b.telefono; }
      if (CONFIG.COPIAR_COLORES) {
        hoja.getRange(fila - 1, desde, 1, hasta - desde + 1)
            .copyTo(hoja.getRange(fila, desde, 1, hasta - desde + 1), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      }
    }

    escribir(hoja, fila, b.nombre, nombre);
    escribir(hoja, fila, colTel, Number(telefono) || telefono);
    escribir(hoja, fila, b.patente, patente);
    escribir(hoja, fila, colEmp, empresa);
    if (b.fecha) escribir(hoja, fila, b.fecha, new Date());

    SpreadsheetApp.flush();
    if (id) cache.put(id, String(fila), 21600); // 6 horas
    const registro = [patente, nombre, telefono, '', empresa, hoja.getName(), fila, colNum(b.patente) - 1];
    agregarAlIndice(registro);
    return { ok: true, fila: fila, columna: b.nombre, registro: registro };
  } finally {
    lock.releaseLock();
  }
}

/* ───────────────────── EDITAR / BORRAR (solo administrador) ───────────────────── */
// La app manda: { hoja, fila, col (columna de la patente, desde 0), patenteActual } y, para editar,
// los datos nuevos { nombre, telefono, empresa, patente }.
// Solo se tocan las 4 celdas de ese registro: en la misma fila hay otros bloques que no se tocan.

function ubicarRegistro(hoja, d) {
  const fila = Number(d.fila), col = Number(d.col);
  if (!(fila >= 1) || !(col >= 0)) throw new Error('No se sabe dónde está ese registro. Busca de nuevo e intenta otra vez.');
  const ancho = hoja.getLastColumn();
  const cabecera = hoja.getRange(1, 1, Math.min(5, hoja.getLastRow()), ancho).getDisplayValues();
  const g = mapaGrupos(cabecera)[col];
  if (!g || g.nombre < 0 || g.telefono < 0 || g.empresa < 0) throw new Error('Este registro está en una parte de la hoja que no se puede editar desde la app.');
  const valores = hoja.getRange(fila, 1, 1, ancho).getDisplayValues()[0];
  // Seguridad: si la patente de esa celda ya no es la misma, alguien cambió la hoja: no tocamos nada.
  if (normPatente(valores[col]) !== normPatente(d.patenteActual)) {
    throw new Error('Ese registro cambió en la hoja. Busca de nuevo e intenta otra vez.');
  }
  // Si en esa fila el teléfono está en la columna de empresa (y al revés), respetamos eso.
  let colTel = g.telefono, colEmp = g.empresa;
  if (!pareceTel(valores[colTel]) && pareceTel(valores[colEmp])) { colTel = g.empresa; colEmp = g.telefono; }
  return { fila: fila, col: col, nombre: g.nombre, telefono: colTel, empresa: colEmp };
}

function editar(d) {
  const nombre   = limpiar(d.nombre);
  const telefono = String(d.telefono || '').replace(/\D/g, '');
  const patente  = normPatente(d.patente);
  const empresa  = limpiar(d.empresa);
  if (!nombre || !telefono || !patente || !empresa) throw new Error('Faltan datos');

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('La hoja está ocupada, intenta de nuevo');
  try {
    const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(d.hoja || CONFIG.HOJA);
    if (!hoja) throw new Error('No encuentro la pestaña "' + (d.hoja || CONFIG.HOJA) + '"');
    const u = ubicarRegistro(hoja, d);
    hoja.getRange(u.fila, u.nombre + 1).setValue(nombre);
    hoja.getRange(u.fila, u.telefono + 1).setValue(Number(telefono) || telefono);
    hoja.getRange(u.fila, u.col + 1).setValue(patente);
    hoja.getRange(u.fila, u.empresa + 1).setValue(empresa);
    SpreadsheetApp.flush();
    const registro = [patente, nombre, telefono, '', empresa, hoja.getName(), u.fila, u.col];
    cambiarEnIndice(hoja.getName(), u.fila, u.col, registro);
    return { ok: true, registro: registro };
  } finally {
    lock.releaseLock();
  }
}

function borrar(d) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('La hoja está ocupada, intenta de nuevo');
  try {
    const hoja = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(d.hoja || CONFIG.HOJA);
    if (!hoja) throw new Error('No encuentro la pestaña "' + (d.hoja || CONFIG.HOJA) + '"');
    const u = ubicarRegistro(hoja, d);
    // Se vacían solo las celdas del registro (se mantienen los colores de la hoja).
    [u.nombre, u.telefono, u.col, u.empresa].forEach(function (c) { hoja.getRange(u.fila, c + 1).clearContent(); });
    SpreadsheetApp.flush();
    // Anotamos el espacio que quedó libre: el próximo registro nuevo se guarda ahí.
    try { if (hoja.getName() === CONFIG.HOJA) anotarHueco(u.fila, u.nombre + 1); } catch (err) {}
    cambiarEnIndice(hoja.getName(), u.fila, u.col, null);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/* ───────────────────────── BUSCAR ───────────────────────── */

function buscar(texto) {
  const q = normPatente(texto);
  if (q.length < 3) return { ok: false, error: 'Escribe al menos 3 caracteres de la patente' };

  const resultados = [];
  leerIndice().forEach(function (r) {
    const n = r[0];
    if (n.indexOf(q) === -1 && !unaLetraDistinta(n, q)) return;
    resultados.push({
      patente: n, nombre: r[1], telefono: r[2], telefono2: r[3], empresa: r[4],
      hoja: r[5], fila: r[6], col: r[7], exacta: n === q
    });
  });

  // Exactas primero; dentro de cada grupo, las más recientes (más abajo) primero
  resultados.sort(function (a, b) {
    if (a.exacta !== b.exacta) return a.exacta ? -1 : 1;
    return b.fila - a.fila;
  });

  return { ok: true, consulta: q, total: resultados.length, resultados: resultados.slice(0, CONFIG.MAX_RESULTADOS) };
}

/* ───────────────────────── ÍNDICE (para que todo sea rápido) ─────────────────────────
 * En vez de leer toda la hoja en cada búsqueda, armamos una lista con todas las patentes:
 *   [patente, nombre, teléfono, teléfono 2, empresa, pestaña, fila]
 * y la guardamos en la memoria rápida de Google (CacheService) por unos minutos.
 * Cuando la app guarda un registro, se agrega a la lista al tiro.
 * Si alguien edita la hoja a mano, la lista se renueva sola (al editar, o a los 10 minutos).
 */
const INDICE_CLAVE = 'indice_v2';
const INDICE_SEGUNDOS = 600;   // 10 minutos
const INDICE_TROZO = 90000;    // la memoria rápida acepta ~100 KB por casilla

function leerIndice() {
  const guardado = leerIndiceCache();
  if (guardado) return guardado;
  const indice = construirIndice();
  guardarIndiceCache(indice);
  return indice;
}

// Para cada columna de patente: en qué columnas (desde 0) están el nombre, el teléfono y la empresa.
// Los bloques detectados por los títulos mandan; los fijos de CONFIG completan lo que falte.
function mapaGrupos(datos) {
  const grupos = [{ nombre: CONFIG.COL_NOMBRE, telefono: CONFIG.COL_TELEFONO, patente: CONFIG.COL_PATENTE, empresa: CONFIG.COL_EMPRESA }]
    .concat(CONFIG.OTROS_GRUPOS || []);
  const mapa = {};
  grupos.forEach(function (g) {
    mapa[colNum(g.patente) - 1] = { nombre: colNum(g.nombre) - 1, telefono: colNum(g.telefono) - 1, empresa: colNum(g.empresa) - 1 };
  });
  const detectados = detectarGrupos(datos);
  Object.keys(detectados).forEach(function (p) {
    const d = detectados[p], f = mapa[p] || {};
    mapa[p] = {
      nombre:   d.nombre   >= 0 ? d.nombre   : (f.nombre   != null ? f.nombre   : -1),
      telefono: d.telefono >= 0 ? d.telefono : (f.telefono != null ? f.telefono : -1),
      empresa:  d.empresa  >= 0 ? d.empresa  : (f.empresa  != null ? f.empresa  : -1)
    };
  });
  return mapa;
}

function construirIndice() {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  const hojas = CONFIG.HOJAS_BUSQUEDA.length
    ? CONFIG.HOJAS_BUSQUEDA.map(function (n) { return libro.getSheetByName(n); }).filter(Boolean)
    : libro.getSheets();

  const indice = [];
  hojas.forEach(function (hoja) {
    const datos = hoja.getDataRange().getDisplayValues();
    const grupoPorCol = mapaGrupos(datos);
    for (let r = 0; r < datos.length; r++) {
      const fila = datos[r];
      for (let c = 0; c < fila.length; c++) {
        const bruto = fila[c];
        if (!bruto) continue;
        const n = normPatente(bruto);
        if (!pareceePatente(n)) continue;

        const g = grupoPorCol[c];
        const reg = g ? {
          nombre:   fila[g.nombre] || '',
          telefono: fila[g.telefono] || '',
          empresa:  fila[g.empresa] || ''
        } : adivinar(fila, c);

        // En algunas filas el teléfono quedó en la columna de empresa y al revés.
        if (!pareceTel(reg.telefono) && pareceTel(reg.empresa)) {
          const t = reg.telefono; reg.telefono = reg.empresa; reg.empresa = t;
        }
        const tels = separarTelefonos(reg.telefono);
        // El último dato es la columna de la patente (desde 0): sirve para saber qué editar o borrar.
        indice.push([n, limpiar(reg.nombre), tels[0] || '', tels[1] || '', limpiar(reg.empresa), hoja.getName(), r + 1, c]);
      }
    }
  });
  return indice;
}

function leerIndiceCache() {
  try {
    const cache = CacheService.getScriptCache();
    const n = Number(cache.get(INDICE_CLAVE + '_n'));
    if (!n) return null;
    const claves = [];
    for (let i = 0; i < n; i++) claves.push(INDICE_CLAVE + '_' + i);
    const trozos = cache.getAll(claves);
    let texto = '';
    for (let i = 0; i < n; i++) {
      if (trozos[claves[i]] == null) return null;
      texto += trozos[claves[i]];
    }
    const bytes = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(texto), 'application/x-gzip')).getBytes();
    return JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8'));
  } catch (err) {
    return null;
  }
}

function guardarIndiceCache(indice) {
  try {
    const texto = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(indice), 'application/json')).getBytes());
    const valores = {};
    let n = 0;
    for (let i = 0; i < texto.length; i += INDICE_TROZO) valores[INDICE_CLAVE + '_' + (n++)] = texto.slice(i, i + INDICE_TROZO);
    valores[INDICE_CLAVE + '_n'] = String(n);
    CacheService.getScriptCache().putAll(valores, INDICE_SEGUNDOS);
  } catch (err) {
    // Si no cabe en la memoria rápida, simplemente se lee la hoja la próxima vez.
  }
}

// Cuando la app guarda un registro, lo sumamos a la lista sin volver a leer la hoja.
function agregarAlIndice(registro) {
  const indice = leerIndiceCache();
  if (!indice) return; // no hay lista guardada: se armará completa en la próxima búsqueda
  indice.push(registro);
  guardarIndiceCache(indice);
}

// Cuando el administrador edita (registro nuevo) o borra (null), actualizamos la lista guardada.
function cambiarEnIndice(nombreHoja, fila, col, registro) {
  const indice = leerIndiceCache();
  if (!indice) return; // no hay lista guardada: se armará completa en la próxima búsqueda
  const i = indice.findIndex(function (r) { return r[5] === nombreHoja && r[6] === fila && r[7] === col; });
  if (i >= 0) { if (registro) indice[i] = registro; else indice.splice(i, 1); }
  else if (registro) indice.push(registro);
  guardarIndiceCache(indice);
}

// Si alguien edita la hoja a mano, borramos la lista para que se arme de nuevo.
function onEdit() {
  try { CacheService.getScriptCache().remove(INDICE_CLAVE + '_n'); } catch (err) {}
}

// Lee los títulos de las primeras filas y arma un grupo por cada columna "PATENTE":
// NOMBRE a la izquierda, TELÉFONO entre nombre y patente, EMPRESA/ÁREA a la derecha.
// (Tolera faltas de ortografía como "EMPESA O ÁEA" o "TELEFONO CELULA".)
function detectarGrupos(datos) {
  const grupos = {};
  for (let r = 0; r < Math.min(5, datos.length); r++) {
    const t = datos[r].map(function (v) { return String(v).toUpperCase(); });
    const es = function (re) { return t.map(function (v, i) { return re.test(v) ? i : -1; }).filter(function (i) { return i >= 0; }); };
    const pats = es(/PATENTE|MATR[IÍ]CULA/), noms = es(/NOMB/), tels = es(/TEL[EÉ]F|CELU/), emps = es(/EMP|[AÁ]REA|[AÁ]EA/);
    if (!pats.length) continue;
    pats.forEach(function (p) {
      const nom = noms.filter(function (i) { return i < p; }).pop();
      if (nom == null) return;
      const sigNom = noms.filter(function (i) { return i > p; })[0];
      const tel = tels.filter(function (i) { return i > nom && i < p; }).pop();
      const emp = emps.filter(function (i) { return i > p && (sigNom == null || i < sigNom); })[0];
      grupos[p] = { nombre: nom, telefono: tel == null ? -1 : tel, empresa: emp == null ? -1 : emp };
    });
    return grupos;
  }
  return grupos;
}

// "998804494/" o "996396880/961396880" → ["998804494"] / ["996396880", "961396880"]
function separarTelefonos(v) {
  return String(v || '').split(/[\/,;]|\by\b|\s{2,}/)
    .map(function (x) { return x.replace(/[^\d+]/g, ''); })
    .filter(function (x) { return x.replace(/\D/g, '').length >= 6; });
}
function pareceTel(v) {
  const s = String(v || '').trim();
  return s.replace(/\D/g, '').length >= 6 && /^[\d\s+()\/.,-]+$/.test(s);
}

// Misma largo y solo 1 carácter distinto (ej. RVWG14 vs RVWG15). Solo para patentes completas.
function unaLetraDistinta(a, b) {
  if (b.length < 5 || a.length !== b.length) return false;
  let dif = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++dif > 1) return false;
  return dif === 1;
}

// Para patentes en columnas que no están configuradas: mira las celdas vecinas.
function adivinar(fila, c) {
  const reg = { nombre: '', telefono: '', empresa: '' };
  const desde = Math.max(0, c - 5), hasta = Math.min(fila.length - 1, c + 5);
  for (let i = c - 1; i >= desde && !reg.nombre; i--) {
    const v = String(fila[i]).trim();
    if (/[a-záéíóúñ]/i.test(v) && !pareceePatente(normPatente(v)) && !esTelefono(v)) reg.nombre = v;
  }
  for (let i = desde; i <= hasta; i++) {
    if (i === c) continue;
    const v = String(fila[i]).trim();
    if (!reg.telefono && esTelefono(v)) reg.telefono = v;
  }
  for (let i = c + 1; i <= hasta && !reg.empresa; i++) {
    const v = String(fila[i]).trim();
    if (v && /[a-záéíóúñ]/i.test(v) && !esTelefono(v)) reg.empresa = v;
  }
  return reg;
}

/* ───────────────────────── AYUDANTES ───────────────────────── */

// Busca el último nombre escrito en esa columna de nombres y devuelve la fila siguiente.
function siguienteFila(hoja, letra) {
  const col = colNum(letra || CONFIG.COL_NOMBRE);
  const ultima = hoja.getLastRow();
  if (ultima < 1) return 1;
  const valores = hoja.getRange(1, col, ultima, 1).getValues();
  for (let i = valores.length - 1; i >= 0; i--) {
    if (String(valores[i][0]).trim() !== '') return i + 2;
  }
  return 1;
}

/* ───────────── ESPACIOS VACÍOS ENTREMEDIO ─────────────
 * Cuando el administrador borra un registro queda una fila vacía en su bloque.
 * El próximo registro nuevo se guarda ahí en vez de ir al final.
 * También se revisan las últimas filas de cada bloque, por si quedó un espacio
 * vacío de antes (o alguien borró a mano).
 */
const HUECOS_PROP = 'huecos';
const HUECOS_VENTANA = 300; // cuántas filas hacia arriba (desde el último nombre) se revisan

function leerHuecos() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(HUECOS_PROP) || '[]'); }
  catch (err) { return []; }
}

function anotarHueco(fila, colNombre) {
  const lista = leerHuecos();
  lista.push([fila, colNombre]);
  PropertiesService.getScriptProperties().setProperty(HUECOS_PROP, JSON.stringify(lista.slice(-200)));
}

function columnasBloque(b) {
  const cols = [b.nombre, b.telefono, b.patente, b.empresa].map(colNum);
  return { cols: cols, desde: Math.min.apply(null, cols), hasta: Math.max.apply(null, cols) };
}

function filaVacia(fila, c) {
  return c.cols.every(function (col) { return String(fila[col - c.desde]).trim() === ''; });
}

function buscarHueco(hoja, bloques) {
  const maxFilas = hoja.getMaxRows();

  // 1) Espacios que dejó el administrador al borrar (el de más arriba primero).
  const lista = leerHuecos().sort(function (a, b) { return a[0] - b[0]; });
  let elegido = null, usados = 0;
  for (let i = 0; i < lista.length && !elegido; i++) {
    usados++;
    const h = lista[i];
    const b = bloques.find(function (x) { return colNum(x.nombre) === h[1]; });
    if (!b || h[0] < 2 || h[0] > maxFilas) continue;
    const c = columnasBloque(b);
    const fila = hoja.getRange(h[0], c.desde, 1, c.hasta - c.desde + 1).getDisplayValues()[0];
    if (filaVacia(fila, c)) elegido = { b: b, fila: h[0] };
  }
  if (usados) PropertiesService.getScriptProperties().setProperty(HUECOS_PROP, JSON.stringify(lista.slice(usados)));
  if (elegido) return elegido;

  // 2) Filas vacías entremedio en la parte final de cada bloque.
  for (let i = 0; i < bloques.length; i++) {
    const b = bloques[i], c = columnasBloque(b);
    const ultima = siguienteFila(hoja, b.nombre) - 1; // fila del último nombre
    const desdeFila = Math.max(6, ultima - HUECOS_VENTANA); // las primeras filas son títulos
    if (ultima - desdeFila < 1) continue;
    const filas = hoja.getRange(desdeFila, c.desde, ultima - desdeFila, c.hasta - c.desde + 1).getDisplayValues();
    for (let r = 0; r < filas.length; r++) {
      if (filaVacia(filas[r], c)) return { b: b, fila: desdeFila + r };
    }
  }
  return null;
}

function normPatente(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function pareceePatente(n) { return /^[A-Z0-9]{4,8}$/.test(n) && /[A-Z]/.test(n) && /\d/.test(n); }
function esTelefono(v) { const d = String(v).replace(/\D/g, ''); return d.length >= 6 && d.length <= 12 && /^[\d\s+()-]+$/.test(String(v).trim()); }

function escribir(hoja, fila, letra, valor) {
  hoja.getRange(fila, colNum(letra)).setValue(valor);
}

function colNum(letra) {
  let n = 0;
  String(letra).toUpperCase().split('').forEach(function (c) { n = n * 26 + (c.charCodeAt(0) - 64); });
  return n;
}

function limpiar(v) { return String(v || '').trim().replace(/\s+/g, ' '); }

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
