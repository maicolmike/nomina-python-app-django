// $("id") -> atajo para document.getElementById("id"). Busca un elemento de
// la página por su id y lo devuelve para modificarlo o leerlo.
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------------------
// ESTADO EN MEMORIA DE LA INTERFAZ
// ---------------------------------------------------------------------------
// estado      -> toda la información que llegó del servidor (/api/estado):
//                config, partido, nómina, espera, cupos, multas, jugadores...
// seleccionado-> el jugador elegido en el autocompletado (para anotar)
// sugerencias -> los resultados visibles del autocompletado «voy»
// indiceActivo-> cuál sugerencia está resaltada (flechas arriba/abajo)
// editandoConfig / editandoPartidoId / editandoMotivoId / editandoMultaId
//              -> guardan si estamos editando algo, y qué id (para guardar)
// partidoEnVista -> si estamos viendo la nómina de OTRO partido guardado
// editandoPartidoDelHistorial -> true si editamos un partido en estado "guardado" (historial)
let estado = null;
let seleccionado = null;
let sugerencias = [];
let indiceActivo = -1;
let editandoConfig = false;
let editandoPartidoId = null;
let editandoPartidoDelHistorial = false;
let editandoMotivoId = null;
let editandoReglaId = null;
let editandoReglaMultaId = null;
let editandoMotivoConfigId = null;
let partidoEnVista = null;
// Recuerdan si los bloques de la pestaña Multas están desplegados. Así el
// listado no se vuelve a cerrar cada vez que se paga/abona una multa.
// El listado de multas arranca visible; los otros dos bloques, plegados.
let multasActivasAbiertas = true;
let multasPagadasAbiertas = false;
let multasExpulsadosAbiertas = false;

// ESTADOS -> etiquetas en pantalla para cada estado que puede tener un partido.
const ESTADOS = {
  abierta: "NÓMINA ABIERTA",
  cerrada: "NÓMINA CERRADA",
  en_juego: "EN JUEGO",
  finalizada: "FINALIZADO",
  cancelada: "CANCELADO",
};

// Envía solicitudes a la API del backend y convierte la respuesta JSON en un objeto JavaScript.
async function api(ruta, opciones = {}) {
  const res = await fetch(ruta, {
    headers: { "Content-Type": "application/json" },
    ...opciones,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(datos.error || "Error inesperado");
  return datos;
}

// ------------------------------------------------------- utilidades y pintado
// pesos(1234) -> "$1.234". Formatea un número como dinero colombiano.
// esc("a<b>") -> "a&lt;b&gt;". Escapa el texto para poder mostrarlo seguro en HTML.
// emoji("F")  -> 🌹 (mujer) u ⚽ (hombre). Mismo criterio que el servidor.
const pesos = (n) => "$" + Number(n || 0).toLocaleString("es-CO");
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const emoji = (g) => (g === "F" ? "🌹" : "⚽");

// pintarReglamento(texto) -> convierte el texto de las reglas/multas en HTML
// con formato: resalta horas, montos en $, cantidades (2 mujeres, 15 días...).
// Ese texto se guarda simple en la base, pero se muestra bonito en pantalla.
function pintarReglamento(texto) {
  const patron = /(\b\d{1,2}:\d{2}\s*(?:am|pm|a\.m\.|p\.m\.)\b)|(\b\d{1,2})\s*(am|pm)\b|(\$\s?\d[\d]*(?:\.\d{3})*)|(\b\d{1,3}(?:\.\d{3})+\s*(?:pesos|peso)?)\b|(\b\d+)\s+(mujeres|hombres|mujer|hombre)\b|(\b\d+)\s+d[ií]as?\b/gi;
  return String(texto || "").split("\n").map((linea, n) => {
    let t = esc(linea.trim()).replace(/^\d+[.)]?\s*/, "");
    if (!t) return "";
    const resaltado = t.replace(patron, (m, hora, horaNum, sufijo, monto, miles, genNum, gen, diasNum) => {
      if (hora) return "<b>" + hora + "</b>";
      if (horaNum) return "<b>" + horaNum + "</b>" + (sufijo || "");
      if (monto) return '<span class="valor">' + monto + "</span>";
      if (miles) return '<span class="valor">' + miles + "</span>";
      if (genNum) return "<b>" + genNum + "</b> " + gen;
      if (diasNum) return "<b>" + diasNum + "</b> días";
      return m;
    });
    return `<div class="regla"><span class="num">${n + 1}</span><span>${resaltado}</span></div>`;
  }).join("");
}

// aviso(texto, error) -> muestra un mensaje temporal debajo del buscador.
// Con "error" = true se pinta en rojo. El mensaje se oculta solo a los 5
// segundos (no debe quedar pegado en pantalla).
let avisoTimer = null;
function aviso(texto, error = false) {
  const el = $("aviso");
  el.textContent = texto || "";
  el.classList.toggle("error", error);
  el.classList.toggle("oculto", !texto);
  clearTimeout(avisoTimer);
  if (texto) {
    avisoTimer = setTimeout(() => {
      el.textContent = "";
      el.classList.add("oculto");
    }, 5000);
  }
}

// cargar(id) -> pide al servidor el estado completo (o el de un partido con id)
// y lo guarda en "estado"; luego repinta toda la pantalla con pintar().
async function cargar(id = null) {
  estado = await api("/api/estado" + (id ? `?id=${id}` : ""));
  pintar();
}

// Recordar en el navegador qué nómina está viendo la persona: así, al recargar
// la página, se queda en el partido que estaba mirando (p. ej. el del domingo)
// y NO salta al que la directiva esté usando. Si no está viendo ningún partido
// especial (partidoEnVista = null), se muestra el partido en uso, como siempre.
const CLAVE_VISTA = "partido_vista";
function guardarVistaSeleccionada() {
  if (partidoEnVista) localStorage.setItem(CLAVE_VISTA, String(partidoEnVista));
  else localStorage.removeItem(CLAVE_VISTA);
}

// ------------------------------------------------------------------ pintado
// pintar() -> recibe el estado del servidor (guardado en "estado") y actualiza
// los paneles, tablas y textos visibles en la página.
function pintar() {
  const dir = estado.rol === "directiva";
  document.querySelectorAll(".solo-directiva").forEach((el) => {
    if (el.classList.contains("tab")) return;
    el.classList.toggle("oculto", !dir);
  });
  $("card-motivos-personalizados").classList.add("oculto");
  $("card-cancha-nueva").classList.add("oculto");
  // El historial de partidos siempre arranca oculto: solo se ve al pulsar "Ver".
  $("card-historial").classList.add("oculto");
  $("btn-ver-historial").textContent = "Ver";
  // El formulario de partido solo aparece al pulsar "Crear partido".
  $("card-crear-partido").classList.add("oculto");
  // El formulario de registro de multa solo aparece al pulsar "Registrar multa".
  $("card-registrar-multa").classList.add("oculto");
  // El formulario de donación solo aparece al pulsar "Registrar donación".
  $("card-registrar-donacion").classList.add("oculto");
  // El cuadro de limpieza por corte solo aparece al pulsar "Eliminar multas".
  $("card-limpiar-corte").classList.add("oculto");
  // El formulario de jugador solo aparece al pulsar "Registrar jugador".
  $("card-registrar-jugador").classList.add("oculto");
  $("modal-multa-nomina").classList.add("oculto");
  $("modal-reemplazo").classList.add("oculto");
  $("btn-login").classList.toggle("oculto", dir || !estado.requiere_pin);
  $("btn-logout").classList.toggle("oculto", !dir || !estado.requiere_pin);

  const c = estado.config;
  const p = estado.partido;
  $("titulo-grupo").textContent = c.nombre_grupo;
  $("d-fecha").textContent = p ? p.fecha_es : "—";
  $("d-hora").textContent = p ? p.hora_es : "—";
  $("d-cancha").textContent = p ? p.cancha : "—";
  if (p) {
    $("d-ganancia").textContent = pesos(p.ganancia || 0);
    $("d-ganancia-wrap").classList.remove("oculto");
  } else {
    $("d-ganancia-wrap").classList.add("oculto");
  }

  pintarNomina();
  pintarPartidos();
  pintarCanchas();
  pintarMultas();
  pintarDonaciones();
  pintarContabilidad();
  pintarJugadores();
  pintarPermisos();
  pintarConfig();
  pintarReglasConfig();
  pintarReglamentoConfig();
  pintarMotivosConfig();

  $("texto").textContent = estado.texto;
  $("v-reglas").innerHTML = pintarReglamento(estado.texto_reglas || c.reglas);
  $("v-reglamento").innerHTML = pintarReglamento(estado.texto_reglamento || c.reglamento_multas);
}

// pintarNomina() -> dibuja las dos columnas (nómina y lista de espera),
// divididas por género, con los cupos usados y las barras de progreso.
function pintarNomina() {
  const dir = estado.rol === "directiva";
  // Un partido guardado en el historial es de solo lectura: no se anota gente
  // ni se mueve/quita a nadie hasta abrir su nómina desde Partidos.
  const guardado = estado.partido && estado.partido.estado === "guardado";
  const editable = dir && !guardado;
  $("card-anotar").classList.toggle("oculto", guardado || !dir);
  $("nota-guardado").classList.toggle("oculto", !guardado);
  const { mujeres, hombres, usadas_f: uf, usadas_m: um } = estado.cupos;
  const total = mujeres + hombres;
  $("c-mujeres").textContent = `${uf}/${mujeres}`;
  $("c-hombres").textContent = `${um}/${hombres}`;
  $("b-mujeres").style.width = `${mujeres ? (uf / mujeres) * 100 : 0}%`;
  $("b-hombres").style.width = `${hombres ? (um / hombres) * 100 : 0}%`;
  $("c-total").textContent = `(${estado.nomina.length}/${total})`;

  const nominaF = estado.nomina.filter((i) => i.genero === "F");
  const nominaM = estado.nomina.filter((i) => i.genero === "M");
  const esperaF = estado.espera.filter((i) => i.genero === "F");
  const esperaM = estado.espera.filter((i) => i.genero === "M");

  $("lista-nomina").innerHTML = `
    <div class="grupo-genero femenino">
      <div class="encabezado-genero">🌹 Femenino <span>${nominaF.length}/${mujeres}</span></div>
      ${nominaF.length ? nominaF.map((i, n) => filaJugador(i, n + 1, editable, "espera")).join("") : '<p class="vacio">Sin integrantes femeninos.</p>'}
    </div>
    <div class="grupo-genero masculino">
      <div class="encabezado-genero">⚽ Masculino <span>${nominaM.length}/${hombres}</span></div>
      ${nominaM.length ? nominaM.map((i, n) => filaJugador(i, n + 1, editable, "espera")).join("") : '<p class="vacio">Sin integrantes masculinos.</p>'}
    </div>`;

  $("lista-espera").innerHTML = `
    <div class="grupo-genero femenino">
      <div class="encabezado-genero">🌹 Femenino <span>${esperaF.length}</span></div>
      ${esperaF.length ? esperaF.map((i, n) => filaJugador(i, n + 1, editable, "nomina")).join("") : '<p class="vacio">Sin integrantes femeninos en espera.</p>'}
    </div>
    <div class="grupo-genero masculino">
      <div class="encabezado-genero">⚽ Masculino <span>${esperaM.length}</span></div>
      ${esperaM.length ? esperaM.map((i, n) => filaJugador(i, n + 1, editable, "nomina")).join("") : '<p class="vacio">Sin integrantes masculinos en espera.</p>'}
    </div>`;

  $("hint-corte").textContent = estado.corte_invitados.texto
    + (estado.corte_invitados.permite
      ? " Recuerda: el invitado requiere nombre de quien lo anota y queda a decisión de la directiva."
      : ` Corte: ${estado.corte_invitados.fecha} a las ${estado.corte_invitados.hora}.`);

}

// filaJugador(i, n, dir, destino) -> el HTML de una fila de la nómina/espera.
// "i" es el registro anotado, "n" su número, "dir" si es directiva (muestra
// botones de mover/quitar) y "destino" hacia qué lista lleva el botón.
function filaJugador(i, n, dir, destino) {
  return `<div class="fila">
    <span class="num">${n}.</span>
    <span class="nombre">${emoji(i.genero)} ${esc(i.nombre)}
      ${i.invitado_por ? `<small>(${esc(i.invitado_por)})</small>` : ""}
      ${i.miembro ? "" : '<span class="etq gris">invitad@</span>'}</span>
    ${dir ? `<button class="btn gris chico" data-mover="${i.id}" data-lista="${destino}">${
      destino === "espera" ? "→ espera" : "→ nómina"}</button>
      ${i.pid ? `<button class="icono" data-multa-jugador="${i.pid}" data-multa-nombre="${esc(i.nombre)}" title="Registrar multa">💸</button>` : ""}
      <button class="icono" data-reemplazar="${i.id}" data-reemplazar-nombre="${esc(i.nombre)}" title="Reemplazar">🔄</button>
      <button class="icono" data-quitar="${i.id}" title="Quitar">🗑</button>` : ""}
  </div>`;
}

// pintarPartidos() -> muestra la lista de partidos guardados, con sus estados
// "en uso" / "viendo" y botones para usar, editar o borrar cada uno.
function pintarPartidos() {
  const dir = estado.rol === "directiva";
  const activoId = estado.partido_activo_id;
  const vistaId = estado.partido_vista_id;
  const r = estado.resumen_partidos;
  $("p-vigentes").textContent = r.vigentes;
  $("p-jugados").textContent = r.jugados;
  $("p-total-recaudado").textContent = pesos(r.recaudado);
  $("c-partidos").textContent = `(${estado.partidos.length})`;
  $("lista-partidos").innerHTML = estado.partidos.map((p) => `
    <div class="tarjeta">
      <div class="encabezado-fila">
        <div>
          <b>${esc(p.fecha_es)} · ${esc(p.hora_es)}</b>
          <p class="detalle">${esc(p.cancha)} · ${p.en_nomina} en nómina · ${p.en_espera} en espera${p.ganancia ? ` · <span class="valor">Ganancia: ${pesos(p.ganancia)}</span>` : ""}</p>
        </div>
        <div style="text-align:right">
          ${String(p.id) === String(activoId) ? '<span class="etq verde">en uso</span>' : ""}
          ${String(p.id) === String(vistaId) && String(p.id) !== String(activoId)
            ? '<span class="etq morada">viendo</span>' : ""}
          ${dir ? `
            <button class="btn claro chico" data-usar-partido="${p.id}">Usar</button>
            <button class="icono" data-editar-partido="${p.id}" title="Editar">✏️</button>
            <button class="icono" data-guardar-partido="${p.id}" title="Guardar en historial">💾</button>
            <button class="icono" data-borrar-partido="${p.id}" title="Borrar">🗑</button>`
            : `<button class="btn claro chico" data-ver-partido="${p.id}">Ver nómina</button>`}
        </div>
      </div>
    </div>`).join("");

  pintarHistorial();
}

// pintarHistorial() -> dibuja el historial de partidos guardados (los que la
// directiva archivó con "Guardar"), ordenado del más antiguo al más reciente,
// de 5 en 5 con paginación. Cada entrada tiene "Ver nómina" y "Re abrir nómina".
const HISTORIAL_POR_PAGINA = 5;
let historialPagina = 1;
let historialBusqueda = "";
let historialTemporizador = null;
function pintarHistorial() {
  const base = estado.historial || [];
  $("c-historial").textContent = `(${base.length})`;
  // Filtro "tipo datatable": busca en fecha, hora, cancha y cantidad anotada.
  const h = historialBusqueda
    ? base.filter((p) => normalizar(
        `${p.fecha_es} ${p.hora_es} ${p.cancha} ${p.en_nomina} ${p.en_espera} ${(p.jugadores || []).join(" ")}`
      ).includes(historialBusqueda))
    : base;
  const totalPaginas = Math.max(1, Math.ceil(h.length / HISTORIAL_POR_PAGINA));
  historialPagina = Math.max(1, Math.min(historialPagina, totalPaginas));
  const desde = (historialPagina - 1) * HISTORIAL_POR_PAGINA;
  const pagina = h.slice(desde, desde + HISTORIAL_POR_PAGINA);

  const contenido = pagina.length ? pagina.map((p) => `
    <div class="fila">
      <span class="nombre"><b>${esc(p.fecha_es)} · ${esc(p.hora_es)}</b>
        <span class="detalle">${esc(p.cancha)} · ${p.en_nomina} en nómina · ${p.en_espera} en espera${p.ganancia ? ` · <span class="valor">Ganancia: ${pesos(p.ganancia)}</span>` : ""}</span></span>
      <button class="btn claro chico" data-ver-partido="${p.id}">Ver nómina</button>
      <button class="btn claro chico" data-abrir-nomina="${p.id}">Re abrir nómina</button>
      <button class="icono" data-editar-historial="${p.id}" title="Editar partido">✏️</button>
      <button class="icono" data-borrar-historial="${p.id}" title="Borrar">🗑</button>
    </div>`).join("")
    : '<p class="vacio">Aún no hay partidos en el historial. Guarda un partido desde la lista de arriba para archivarlo aquí.</p>';

  const controles = h.length > HISTORIAL_POR_PAGINA ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-hist-prev="1" ${historialPagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${historialPagina} de ${totalPaginas}</span>
      <button class="btn claro chico" data-hist-next="1" ${historialPagina >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "";

  $("historial-partidos").innerHTML = contenido + controles;
}

// pintarCanchas() -> dibuja la lista de canchas guardadas (con botones para
// editar y borrar), dentro del panel que se abre con "Agregar cancha". El
// autocompletado de los inputs usa estado.canchas en memoria.
function pintarCanchas() {
  const canchas = estado.canchas || [];
  $("lista-canchas").innerHTML = canchas.length ? canchas.map((c) => `
    <div class="fila">
      <span class="nombre">🏟 ${esc(c.nombre)}</span>
      <button class="icono" data-editar-cancha="${c.id}" title="Editar cancha">✏️</button>
      <button class="icono" data-borrar-cancha="${c.id}" title="Borrar cancha">🗑</button>
    </div>`).join("") : '<p class="vacio">Aún no hay canchas guardadas.</p>';
}

function pintarCanchasNomina() {
  const canchas = estado.canchas || [];
  $("lista-canchas-nomina").innerHTML = canchas.length ? canchas.map((c) => `
    <div class="fila">
      <span class="nombre">🏟 ${esc(c.nombre)}</span>
      <button class="icono" data-editar-cancha="${c.id}" title="Editar cancha">✏️</button>
      <button class="icono" data-borrar-cancha="${c.id}" title="Borrar cancha">🗑</button>
    </div>`).join("") : '<p class="vacio">Aún no hay canchas guardadas.</p>';
}

const CANCHAS_POR_PAGINA = 10;
let canchasPagina = 1;

function pintarCanchasPestana() {
  const canchas = estado.canchas || [];
  const cont = $("lista-canchas-pestana");
  if (!cont) return;
  const totalPaginas = Math.max(1, Math.ceil(canchas.length / CANCHAS_POR_PAGINA));
  canchasPagina = Math.max(1, Math.min(canchasPagina, totalPaginas));
  const desde = (canchasPagina - 1) * CANCHAS_POR_PAGINA;
  const pagina = canchas.slice(desde, desde + CANCHAS_POR_PAGINA);
  const contenido = pagina.length ? pagina.map((c) => `
    <div class="fila">
      <span class="nombre">🏟 ${esc(c.nombre)}</span>
      <button class="icono" data-editar-cancha="${c.id}" title="Editar cancha">✏️</button>
      <button class="icono" data-borrar-cancha="${c.id}" title="Borrar">🗑</button>
    </div>`).join("") : '<p class="vacio">Aún no hay canchas guardadas.</p>';
  const controles = canchas.length ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-canchas-prev="1" ${canchasPagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${canchasPagina} de ${totalPaginas}</span>
      <button class="btn claro chico" data-canchas-next="1" ${canchasPagina >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "";
  cont.innerHTML = contenido + controles;
}

// autocompletarCancha(idInput, idCont) -> hace que escribir en el campo de cancha
// muestre sugerencias de las canchas guardadas (de la base de datos).
function autocompletarCancha(idInput, idCont) {
  const input = $(idInput);
  const caja = $(idCont);
  input.addEventListener("input", () => {
    if (!input.value.trim()) { caja.classList.add("oculto"); return; }
    const texto = input.value.toLowerCase();
    const resultado = (estado.canchas || [])
      .filter((c) => c.nombre.toLowerCase().includes(texto))
      .slice(0, 6);
    caja.innerHTML = resultado.map((c) => `
      <div data-elegir-cancha="${esc(c.nombre)}"><span>🏟 ${esc(c.nombre)}</span></div>`).join("");
    caja.classList.toggle("oculto", !resultado.length);
  });
  input.addEventListener("blur", () => setTimeout(() => caja.classList.add("oculto"), 150));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") caja.classList.add("oculto");
  });
  caja.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const opcion = e.target.closest("div[data-elegir-cancha]");
    if (!opcion) return;
    input.value = opcion.dataset.elegirCancha;
    caja.classList.add("oculto");
  });
}
autocompletarCancha("n-cancha", "n-cancha-sugerencias");
autocompletarCancha("p-cancha", "p-cancha-sugerencias");

// pintarMultas() -> dibuja el resumen (deuda total, vencidas), los motivos de
// multa y las tarjetas de multas, separando activos de eliminados del grupo.
const MULTAS_POR_PAGINA = 5;
const multasPaginas = { activas: 1, pagadas: 1, expulsados: 1 };

// paginaMultas() -> arma las tarjetas de una página (5 registros) y los
// controles anterior/siguiente para cada listado de multas.
function paginaMultas(clave, lista, dir, vacio) {
  const totalPaginas = Math.max(1, Math.ceil(lista.length / MULTAS_POR_PAGINA));
  multasPaginas[clave] = Math.max(1, Math.min(multasPaginas[clave], totalPaginas));
  const desde = (multasPaginas[clave] - 1) * MULTAS_POR_PAGINA;
  const pagina = lista.slice(desde, desde + MULTAS_POR_PAGINA);
  const tarjetas = pagina.length
    ? pagina.map((m) => tarjetaMulta(m, dir)).join("")
    : `<div class="tarjeta"><p class="vacio">${vacio}</p></div>`;
  const controles = lista.length ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-multas-prev="${clave}" ${multasPaginas[clave] <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${multasPaginas[clave]} de ${totalPaginas}</span>
      <button class="btn claro chico" data-multas-next="${clave}" ${multasPaginas[clave] >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "";
  return `<div class="lista-tarjetas">${tarjetas}</div>${controles}`;
}

function pintarMultas() {
  const dir = estado.rol === "directiva";
  $("c-activas").textContent = estado.resumen_multas.activas;
  $("c-deuda").textContent = pesos(estado.resumen_multas.deuda);
  $("c-vencidas").textContent = estado.resumen_multas.vencidas;
  $("c-pagado").textContent = pesos(estado.resumen_multas.pagado);

  $("m-motivo-comun").innerHTML = '<option value="">— Elegir motivo común —</option>'
    + estado.motivos_multa.map((m) =>
      `<option value="${m.valor}" data-texto="${esc(m.texto)}">${esc(motivoCorto(m.texto))} (${pesos(m.valor)})</option>`).join("");

  const motivos = estado.motivos_multa;
  $("lista-motivos").innerHTML = motivos.length ? motivos.map((m) => `
    <div class="fila">
      <span class="nombre">${esc(m.texto)} <span class="etq naranja">${pesos(m.valor)}</span></span>
      <button class="icono" data-editar-motivo="${m.id}" title="Editar motivo">✏️</button>
      <button class="icono" data-borrar-motivo="${m.id}" title="Borrar motivo">🗑</button>
    </div>`).join("") : '<p class="vacio">Sin motivos de multa. Agrega uno aquí arriba.</p>';

  const pendientes = estado.multas.filter((m) => !m.expulsado && m.estado !== "pagada");
  const pagadas = estado.multas.filter((m) => !m.expulsado && m.estado === "pagada");
  const expulsados = estado.multas.filter((m) => m.expulsado);

  $("lista-multas").innerHTML = `
    <div class="encabezado-seccion">
      <h2 class="titulo-seccion">📋 LISTADO DE MULTAS <small>(${pendientes.length})</small></h2>
      <button class="btn gris chico" data-toggle-multas="1">${multasActivasAbiertas ? "Ocultar" : "Ver"}</button>
    </div>
    <div id="lista-multas-activas" class="${multasActivasAbiertas ? "" : "oculto"}">
      ${paginaMultas("activas", pendientes, dir, "Sin multas pendientes.")}
    </div>
    <div class="encabezado-seccion">
      <h2 class="titulo-seccion">✅ MULTAS PAGADAS <small>(${pagadas.length})</small></h2>
      <button class="btn gris chico" data-toggle-pagadas="1">${multasPagadasAbiertas ? "Ocultar" : "Ver"}</button>
    </div>
    <div id="lista-multas-pagadas" class="${multasPagadasAbiertas ? "" : "oculto"}">
      ${paginaMultas("pagadas", pagadas, dir, "Sin multas pagadas.")}
    </div>
    <div class="encabezado-seccion">
      <h2 class="titulo-seccion">🚫 ELIMINADOS POR NO PAGAR MULTAS <small>(${expulsados.length})</small></h2>
      <button class="btn gris chico" data-toggle-expulsados="1">${multasExpulsadosAbiertas ? "Ocultar" : "Ver"}</button>
    </div>
    <div id="lista-expulsados" class="${multasExpulsadosAbiertas ? "" : "oculto"}">
      ${paginaMultas("expulsados", expulsados, dir, "Sin eliminados por no pagar multas.")}
    </div>`;
}

// motivoCorto("Llegó tarde (regla 4)") -> "Llegó tarde". Quita las referencias
// del tipo "(regla N)" y junta los espacios, para que el motivo se vea limpio.
function motivoCorto(motivo) {
  return String(motivo || "")
    .replace(/\s*\(\s*regla\s+\d+\s*\)\s*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// tarjetaMulta(m, dir) -> el HTML de una tarjeta de multa con su estado
// (pagada/vencida/pendiente), datos y botones de acción para la directiva.
function tarjetaMulta(m, dir) {
  const vencidaPendiente = m.estado === "pendiente" && m.vencida;
  const acciones = dir ? `
    <div style="text-align:right">
      ${!m.expulsado && vencidaPendiente ? `
        <button class="btn rojo chico" data-sacar-grupo="${m.participante_id}" title="Saca del grupo y pasa sus multas a Eliminados">🚫 Sacar del grupo</button>` : ""}
      ${m.expulsado ? `
        <button class="btn claro chico" data-reintegrar="${m.participante_id}" title="Vuelve a integrar al grupo">🔓 Reintegrar</button>` : ""}
      ${m.estado === "pendiente" ? `
        <button class="btn claro chico" data-abonar="${m.id}">Abonar</button>
        <button class="btn verde chico" data-pagar="${m.id}">Pagar</button>` : ""}
      <button class="icono" data-editar-multa="${m.id}" title="Editar multa">✏️</button>
      <button class="icono" data-borrar-multa="${m.id}" title="Borrar">🗑</button>
    </div>` : "";
  return `
    <div class="tarjeta">
      <div class="encabezado-fila">
        <div>
          <b>${esc(m.nombre)} ${emoji(m.genero)}</b>${m.estado === "pagada" ? ' <span class="etq verde">pagada</span>'
            : m.vencida ? ' <span class="etq roja">vencida</span>'
            : ' <span class="etq naranja">pendiente</span>'}
          <p class="dato-multa"><span>Motivo:</span>${esc(motivoCorto(m.motivo))}</p>
          <p class="dato-multa"><span>Fecha:</span>${esc(m.fecha_es)}</p>
          <p class="dato-multa"><span>Valor:</span>${pesos(m.valor)}</p>
          <p class="dato-multa"><span>Plazo:</span>${esc(m.plazo_es)}</p>
          ${m.abono ? `<p class="dato-multa"><span>Abonado:</span>${pesos(m.abono)}</p>` : ""}
          <p class="dato-multa saldo"><span>Saldo:</span><b>${pesos(m.saldo)}</b></p>
        </div>
        ${acciones}
      </div>
    </div>`;
}

// pintarDonaciones() -> dibuja los totales y el listado de donaciones.
let donacionesListaAbierta = true;
const DONACIONES_POR_PAGINA = 5;
let donacionesPagina = 1;

function pintarDonaciones() {
  const dir = estado.rol === "directiva";
  const r = estado.resumen_donaciones;
  $("dn-cantidad").textContent = r.cantidad;
  $("dn-total").textContent = pesos(r.total);
  $("dn-lista-cantidad").textContent = `(${estado.donaciones.length})`;
  $("lista-donaciones").classList.toggle("oculto", !donacionesListaAbierta);
  $("btn-toggle-donaciones").textContent = donacionesListaAbierta ? "Ocultar" : "Ver";
  const donaciones = estado.donaciones;
  const totalPaginas = Math.max(1, Math.ceil(donaciones.length / DONACIONES_POR_PAGINA));
  donacionesPagina = Math.max(1, Math.min(donacionesPagina, totalPaginas));
  const desde = (donacionesPagina - 1) * DONACIONES_POR_PAGINA;
  const pagina = donaciones.slice(desde, desde + DONACIONES_POR_PAGINA);
  const contenido = pagina.length
    ? pagina.map((d) => tarjetaDonacion(d, dir)).join("")
    : '<div class="tarjeta"><p class="vacio">Sin donaciones registradas.</p></div>';
  const controles = donaciones.length ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-donaciones-prev="1" ${donacionesPagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${donacionesPagina} de ${totalPaginas}</span>
      <button class="btn claro chico" data-donaciones-next="1" ${donacionesPagina >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "";
  $("lista-donaciones").innerHTML = contenido + controles;
}

$("btn-toggle-donaciones").addEventListener("click", () => {
  donacionesListaAbierta = !donacionesListaAbierta;
  $("lista-donaciones").classList.toggle("oculto", !donacionesListaAbierta);
  $("btn-toggle-donaciones").textContent = donacionesListaAbierta ? "Ocultar" : "Ver";
});

// pintarContabilidad() -> totales de nómina, multas y donaciones, el total
// general y el detalle de los registros que forman cada total.
const ctAbiertos = { nomina: false, multas: false, donaciones: false };
const CT_POR_PAGINA = 5;
const ctPaginas = { nomina: 1, multas: 1, donaciones: 1 };

// paginaContabilidad() -> arma las filas de una página (5 registros) y los
// controles anterior/siguiente, igual que la paginación del historial.
function paginaContabilidad(clave, detalle, fila, vacio) {
  const totalPaginas = Math.max(1, Math.ceil(detalle.length / CT_POR_PAGINA));
  ctPaginas[clave] = Math.max(1, Math.min(ctPaginas[clave], totalPaginas));
  const desde = (ctPaginas[clave] - 1) * CT_POR_PAGINA;
  const pagina = detalle.slice(desde, desde + CT_POR_PAGINA);
  const contenido = pagina.length
    ? pagina.map(fila).join("")
    : `<p class="vacio">${vacio}</p>`;
  const controles = detalle.length ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-ct-prev="${clave}" ${ctPaginas[clave] <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${ctPaginas[clave]} de ${totalPaginas}</span>
      <button class="btn claro chico" data-ct-next="${clave}" ${ctPaginas[clave] >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "";
  return contenido + controles;
}

function pintarContabilidad() {
  const c = estado.contabilidad;
  $("ct-nomina").textContent = pesos(c.nomina.total);
  $("ct-multas").textContent = pesos(c.multas.total);
  $("ct-donaciones").textContent = pesos(c.donaciones.total);
  $("ct-total").textContent = pesos(c.total);
  $("ct-formula").textContent =
    `Nómina ${pesos(c.nomina.total)} + Multas ${pesos(c.multas.total)}`
    + ` + Donaciones ${pesos(c.donaciones.total)}`;
  $("ct-nomina-origen").textContent =
    `${c.nomina.cantidad} partido${c.nomina.cantidad === 1 ? "" : "s"} con ganancia`;
  $("ct-multas-origen").textContent =
    `${c.multas.cantidad} multa${c.multas.cantidad === 1 ? "" : "s"} pagada${c.multas.cantidad === 1 ? "" : "s"}`;
  $("ct-donaciones-origen").textContent =
    `${c.donaciones.cantidad} donación${c.donaciones.cantidad === 1 ? "" : "es"} registrada${c.donaciones.cantidad === 1 ? "" : "s"}`;

  $("ct-detalle-nomina").innerHTML = paginaContabilidad(
    "nomina", c.nomina.detalle,
    (p) => `
      <div class="fila">
        <span class="nombre">${esc(p.fecha_es)}<small>${esc(p.cancha)}</small></span>
        <b class="ct-monto ct-nomina">${pesos(p.ganancia)}</b>
      </div>`,
    "Sin partidos con ganancia registrada.");

  $("ct-detalle-multas").innerHTML = paginaContabilidad(
    "multas", c.multas.detalle,
    (m) => {
      const motivo = motivoCorto(m.motivo);
      return `
        <div class="fila">
          <span class="nombre">${esc(m.nombre)}<small>${esc(m.fecha_es)}${motivo ? ` · ${esc(motivo)}` : ""} · Multa de ${pesos(m.valor)}</small></span>
          <b class="ct-monto ct-multas">${pesos(m.abono)}</b>
        </div>`;
    },
    "Sin multas pagadas registradas.");

  $("ct-detalle-donaciones").innerHTML = paginaContabilidad(
    "donaciones", c.donaciones.detalle,
    (d) => `
      <div class="fila">
        <span class="nombre">${esc(d.nombre)}<small>${esc(d.fecha_es)}</small></span>
        <b class="ct-monto ct-donaciones">${pesos(d.valor)}</b>
      </div>`,
    "Sin donaciones registradas.");

  for (const clave of ["nomina", "multas", "donaciones"]) {
    const boton = document.querySelector(`[data-toggle-ct="${clave}"]`);
    const detalle = $(`ct-detalle-${clave}`);
    if (!boton || !detalle) continue;
    boton.textContent = ctAbiertos[clave] ? "Ocultar" : "Ver";
    detalle.classList.toggle("oculto", !ctAbiertos[clave]);
  }
}

document.querySelectorAll("[data-toggle-ct]").forEach((b) => {
  b.addEventListener("click", () => {
    const clave = b.dataset.toggleCt;
    ctAbiertos[clave] = !ctAbiertos[clave];
    if (ctAbiertos[clave]) ctPaginas[clave] = 1;
    pintarContabilidad();
  });
});

// tarjetaDonacion(d, dir) -> el HTML de una donación con sus datos y los
// botones de editar/borrar para la directiva.
function tarjetaDonacion(d, dir) {
  const acciones = dir ? `
    <div style="text-align:right">
      <button class="icono" data-editar-donacion="${d.id}" title="Editar donación">✏️</button>
      <button class="icono" data-borrar-donacion="${d.id}" title="Borrar">🗑</button>
    </div>` : "";
  return `
    <div class="tarjeta">
      <div class="encabezado-fila">
        <div>
          <b>${esc(d.nombre)}</b>
          <p class="dato-multa"><span>Fecha:</span>${esc(d.fecha_es)}</p>
          <p class="dato-multa saldo"><span>Valor:</span><b>${pesos(d.valor)}</b></p>
        </div>
        ${acciones}
      </div>
    </div>`;
}

// pintarJugadores() -> dibuja la lista de jugadores con su estado (activo,
// expulsado, invitad@, deuda) y botones de editar para la directiva.
// Se muestra de 10 en 10, con paginación como el historial de partidos.
const JUGADORES_POR_PAGINA = 10;
let jugadoresPagina = 1;
let filtroJugadores = "";

// mesesInactividad() -> plazo configurado en Configuración para marcar a un
// jugador como inactivo (por defecto, 3 meses).
function mesesInactividad() {
  return Math.max(1, Number(estado.config && estado.config.meses_inactividad) || 3);
}

// jugadoresVisibles() -> aplica el filtro elegido en el select: los que llevan
// el plazo configurado sin jugar ni invitar, o los que no tienen ningún registro.
function jugadoresVisibles() {
  if (filtroJugadores === "inactivos") {
    return estado.jugadores.filter((j) => j.inactivo);
  }
  if (filtroJugadores === "sin-registro") {
    return estado.jugadores.filter((j) => j.sin_actividad);
  }
  return estado.jugadores;
}

// tiempoSinActividad(j) -> texto corto de la columna Inactividad ("hace 24 d",
// "hace 4 m"). Los días los calcula el servidor desde la última actividad.
function tiempoSinActividad(j) {
  const dias = j.dias_sin_actividad;
  if (dias === null || dias === undefined) return "—";
  if (dias === 0) return "hoy";
  if (dias < mesesInactividad() * 30) return `hace ${dias} d`;
  const meses = Math.floor(dias / 30);
  return meses < 12 ? `hace ${meses} m` : `hace ${Math.floor(dias / 365)} a`;
}

function fechaCorta(iso) {
  if (!iso) return "";
  const [anio, mes, dia] = iso.split("-");
  return `${dia}/${mes}/${anio}`;
}

function pintarJugadores() {
  const dir = estado.rol === "directiva";
  const visibles = jugadoresVisibles();
  $("c-jugadores").textContent = filtroJugadores
    ? `(${visibles.length} de ${estado.jugadores.length})`
    : `(${estado.jugadores.length})`;
  const totalPaginas = Math.max(1, Math.ceil(visibles.length / JUGADORES_POR_PAGINA));
  jugadoresPagina = Math.max(1, Math.min(jugadoresPagina, totalPaginas));
  const desde = (jugadoresPagina - 1) * JUGADORES_POR_PAGINA;
  const pagina = visibles.slice(desde, desde + JUGADORES_POR_PAGINA);
  $("lista-jugadores").innerHTML = (visibles.length
      ? '<div class="encabezado-fila"><span class="nombre">Nombre y apellido</span>'
        + '<span class="datos-jugador">'
        + '<span class="partidos" title="Partidos jugados en el historial">N° partidos</span>'
        + '<span class="invitados" title="Invitad@s que ha llevado en todas las nóminas">Invitados</span>'
        + '<span class="inactividad" title="Días desde que jugó o envió un invitad@ por última vez">Inactividad</span>'
        + '</span>'
        + (dir ? '<span class="acciones">Acciones</span>' : "") + '</div>'
      : `<p class="vacio">${estado.jugadores.length
          ? "Ningún jugador coincide con el filtro."
          : "Sin jugadores registrados."}</p>`)
    + pagina.map((j) => {
      const etiquetas =
          (j.activo ? "" : '<span class="etq gris">inactivo</span>')
        + (j.expulsado ? '<span class="etq roja">expulsado</span>' : "")
        + (j.miembro ? "" : '<span class="etq gris">invitad@</span>')
        + (j.deuda ? `<span class="etq naranja">debe ${pesos(j.deuda)}</span>` : "")
        + (j.permiso
          ? `<span class="etq morada permiso" title="Permiso: ${esc(j.permiso)}">permiso: ${esc(j.permiso)}</span>`
          : "");
      const ultima = j.ultima_actividad
        ? `Última actividad: ${fechaCorta(j.ultima_actividad)}`
        : "Nunca jugó ni envió invitad@s; se cuenta desde la primera nómina"
          + (estado.inicio_nominas ? ` (${fechaCorta(estado.inicio_nominas)})` : "");
      return `
    <div class="fila" data-jugador="${j.id}">
      <span class="nombre">
        <span>${emoji(j.genero)} ${esc(j.nombre)}</span>
        ${etiquetas ? `<span class="estado">${etiquetas}</span>` : ""}
      </span>
      <span class="datos-jugador">
        <span class="partidos" title="Partidos jugados en el historial">${j.partidos || 0}</span>
        <span class="invitados" title="Invitad@s que ha llevado en todas las nóminas">${j.invitados || 0}</span>
        <span class="inactividad ${j.inactivo ? "alerta" : ""}" title="${ultima}">${tiempoSinActividad(j)}</span>
      </span>
      ${dir ? `
      <span class="acciones">
        <button class="icono" data-editar-jugador="${j.id}" title="Editar nombre">✏️</button>
        <button class="icono" data-activo="${j.id}" data-valor="${j.activo ? 0 : 1}"
          title="${j.activo ? "Inactivar" : "Activar"}">${j.activo ? "🚫" : "✔️"}</button>
        <button class="icono" data-expulsado="${j.id}" data-valor="${j.expulsado ? 0 : 1}"
          title="${j.expulsado ? "Readmitir" : "Expulsar por multas"}">${j.expulsado ? "🔓" : "🔒"}</button>
        <button class="icono" data-borrar-jugador="${j.id}" title="Borrar">🗑</button>
      </span>` : ""}
      </div>`;
    }).join("")
    + (visibles.length > JUGADORES_POR_PAGINA ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-jug-prev="1" ${jugadoresPagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${jugadoresPagina} de ${totalPaginas}</span>
      <button class="btn claro chico" data-jug-next="1" ${jugadoresPagina >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "");
}

// Al cambiar el filtro se vuelve a la primera página de la lista.
$("j-filtro").addEventListener("change", () => {
  filtroJugadores = $("j-filtro").value;
  jugadoresPagina = 1;
  pintarJugadores();
});

// pintarPermisos() -> dibuja los permisos vigentes (quién está ausente y por
// qué motivo). Se muestran de 10 en 10, con paginación como los jugadores.
const PERMISOS_POR_PAGINA = 10;
let permisosPagina = 1;

function pintarPermisos() {
  const permisos = estado.permisos || [];
  $("c-permisos").textContent = `(${permisos.length})`;
  const totalPaginas = Math.max(1, Math.ceil(permisos.length / PERMISOS_POR_PAGINA));
  permisosPagina = Math.max(1, Math.min(permisosPagina, totalPaginas));
  const desde = (permisosPagina - 1) * PERMISOS_POR_PAGINA;
  const pagina = permisos.slice(desde, desde + PERMISOS_POR_PAGINA);
  $("lista-permisos").innerHTML = (permisos.length
    ? pagina.map((p) => `
      <div class="fila">
        <span class="nombre">${esc(p.nombre)}<small> · desde ${esc(p.fecha_es)}</small></span>
        <span class="etq morada permiso">${esc(p.motivo)}</span>
        <button class="icono" data-editar-permiso="${p.id}" title="Editar permiso">✏️</button>
        <button class="icono" data-borrar-permiso="${p.id}" title="Quitar permiso">🗑</button>
      </div>`).join("")
    : '<p class="vacio">Ningún jugador tiene permiso vigente.</p>')
    + (permisos.length > PERMISOS_POR_PAGINA ? `
    <div class="acciones paginacion">
      <button class="btn claro chico" data-perm-prev="1" ${permisosPagina <= 1 ? "disabled" : ""}>‹ Anterior</button>
      <span>Página ${permisosPagina} de ${totalPaginas}</span>
      <button class="btn claro chico" data-perm-next="1" ${permisosPagina >= totalPaginas ? "disabled" : ""}>Siguiente ›</button>
    </div>` : "");
}

// Autocompletado del jugador en PERMISO JUGADORES: al escribir va mostrando
// las coincidencias de la base de jugadores; al elegir una se guarda su id.
let permJugadorId = null;
let permJugadorSugeridas = [];
let permJugadorActivo = -1;
let permJugadorTemporizador = null;
let editandoPermisoId = null;

function permJugadorSugerencias() {
  const q = normalizar($("perm-jugador").value);
  const lista = estado.jugadores.filter((j) => j.activo && !j.expulsado);
  if (!q) {
    permJugadorSugeridas = [];
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    permJugadorSugeridas = empieza.concat(contiene).slice(0, 10);
  }
  permJugadorActivo = -1;
  pintarSugerenciasPermJugador();
}

function pintarSugerenciasPermJugador() {
  const caja = $("perm-jugador-sugerencias");
  if (!permJugadorSugeridas.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = permJugadorSugeridas.map((s, n) => `
    <div data-n="${n}" class="${n === permJugadorActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.permiso ? `permiso: ${esc(s.permiso)}` : (s.miembro ? "grupo" : "invitad@")}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirPermJugador(s) {
  $("perm-jugador").value = s.nombre;
  permJugadorId = s.id;
  $("perm-jugador-sugerencias").classList.add("oculto");
}

// Vuelve el formulario de permisos a modo "agregar".
function resetFormPermiso() {
  editandoPermisoId = null;
  permJugadorId = null;
  $("perm-jugador").value = "";
  $("perm-motivo").value = "";
  $("btn-agregar-permiso").textContent = "Agregar permiso";
  $("btn-cancelar-permiso").classList.add("oculto");
  $("perm-jugador-sugerencias").classList.add("oculto");
}

$("perm-jugador").addEventListener("input", () => {
  permJugadorId = null;
  clearTimeout(permJugadorTemporizador);
  permJugadorTemporizador = setTimeout(permJugadorSugerencias, 140);
});
$("perm-jugador").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    if (!permJugadorSugeridas.length) return;
    e.preventDefault();
    permJugadorActivo = Math.max(0, Math.min(permJugadorSugeridas.length - 1,
      permJugadorActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasPermJugador();
  } else if (e.key === "Enter") {
    if (permJugadorActivo >= 0 && permJugadorSugeridas[permJugadorActivo]) {
      e.preventDefault();
      elegirPermJugador(permJugadorSugeridas[permJugadorActivo]);
    }
  } else if (e.key === "Escape") {
    $("perm-jugador-sugerencias").classList.add("oculto");
  }
});
$("perm-jugador-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirPermJugador(permJugadorSugeridas[Number(div.dataset.n)]);
});

// Ocultar/mostrar la lista de jugadores y la sección de permisos.
$("btn-toggle-lista-jugadores").addEventListener("click", () => {
  const bloque = $("bloque-lista-jugadores");
  bloque.classList.toggle("oculto");
  $("btn-toggle-lista-jugadores").textContent =
    bloque.classList.contains("oculto") ? "Ver" : "Ocultar";
});
$("btn-toggle-permisos").addEventListener("click", () => {
  const bloque = $("bloque-permisos");
  bloque.classList.toggle("oculto");
  $("btn-toggle-permisos").textContent =
    bloque.classList.contains("oculto") ? "Ver" : "Ocultar";
  if (!bloque.classList.contains("oculto")) {
    pintarPermisos();
    $("perm-jugador").focus();
  }
});

// Guarda el motivo por el que un jugador estará ausente de las nóminas.
$("btn-agregar-permiso").addEventListener("click", async () => {
  let participante_id = permJugadorId;
  const motivo = $("perm-motivo").value.trim();
  // Si escribió el nombre completo sin pulsar la sugerencia, se acepta.
  if (!participante_id) {
    const q = normalizar($("perm-jugador").value);
    const exacto = estado.jugadores
      .filter((j) => j.activo && !j.expulsado)
      .find((j) => normalizar(j.nombre) === q);
    if (exacto) participante_id = exacto.id;
  }
  if (!participante_id) { alert("Selecciona el jugador de la lista"); return; }
  if (!motivo) { alert("Escribe el motivo del permiso"); return; }
  try {
    if (editandoPermisoId) {
      await api(`/api/permisos/${editandoPermisoId}/editar`, {
        method: "POST", body: { participante_id, motivo },
      });
      resetFormPermiso();
      await cargar();
      aviso("Permiso actualizado.");
    } else {
      await api("/api/permisos", { method: "POST", body: { participante_id, motivo } });
      resetFormPermiso();
      await cargar();
      aviso("Permiso agregado.");
    }
  } catch (err) {
    alert(err.message);
  }
});
$("btn-cancelar-permiso").addEventListener("click", resetFormPermiso);

// ------------------------------------------------------- buscar jugador
// Input autocompletable bajo "JUGADORES DEL GRUPO": sugiere jugadores de la
// base y, al elegir uno, baja a su fila y la resalta en la lista.
let jBuscarSugeridas = [];
let jBuscarActivo = -1;
let jBuscarTemporizador = null;

function jBuscarSugerencias() {
  const q = normalizar($("j-buscar").value);
  const lista = estado.jugadores.filter((j) => j.activo);
  if (!q) {
    jBuscarSugeridas = [];
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    jBuscarSugeridas = empieza.concat(contiene).slice(0, 10);
  }
  jBuscarActivo = -1;
  pintarSugerenciasBuscarJugador();
}

function pintarSugerenciasBuscarJugador() {
  const caja = $("j-buscar-sugerencias");
  if (!jBuscarSugeridas.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = jBuscarSugeridas.map((s, n) => `
    <div data-n="${n}" class="${n === jBuscarActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}${s.deuda ? ` · debe ${pesos(s.deuda)}` : ""}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirJugadorBuscar(s) {
  $("j-buscar").value = s.nombre;
  $("j-buscar-sugerencias").classList.add("oculto");
  let visibles = jugadoresVisibles();
  let idx = visibles.findIndex((j) => String(j.id) === String(s.id));
  // Si el filtro lo estaba ocultando, se quita para poder encontrarlo.
  if (idx < 0 && filtroJugadores) {
    filtroJugadores = "";
    $("j-filtro").value = "";
    visibles = estado.jugadores;
    idx = visibles.findIndex((j) => String(j.id) === String(s.id));
  }
  if (idx >= 0) {
    jugadoresPagina = Math.floor(idx / JUGADORES_POR_PAGINA) + 1;
    pintarJugadores();
  }
  const fila = document.querySelector(`[data-jugador="${s.id}"]`);
  if (fila) {
    fila.scrollIntoView({ block: "center", behavior: "smooth" });
    fila.classList.add("resaltado");
    setTimeout(() => fila.classList.remove("resaltado"), 2000);
  }
}

$("j-buscar").addEventListener("input", () => {
  clearTimeout(jBuscarTemporizador);
  jBuscarTemporizador = setTimeout(jBuscarSugerencias, 140);
});
$("j-buscar").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    jBuscarActivo = Math.max(0, Math.min(jBuscarSugeridas.length - 1,
      jBuscarActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasBuscarJugador();
  } else if (e.key === "Enter") {
    if (jBuscarActivo >= 0 && jBuscarSugeridas[jBuscarActivo]) {
      e.preventDefault();
      elegirJugadorBuscar(jBuscarSugeridas[jBuscarActivo]);
    }
  } else if (e.key === "Escape") {
    $("j-buscar-sugerencias").classList.add("oculto");
  }
});
$("j-buscar-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirJugadorBuscar(jBuscarSugeridas[Number(div.dataset.n)]);
});

// pintarConfig() -> rellena los campos del formulario de configuración con
// los valores actuales (si no estamos justo editando).
function pintarConfig() {
  const opt = document.querySelector('#j-filtro option[value="inactivos"]');
  if (opt) opt.textContent = `${mesesInactividad()}+ meses sin jugar ni invitar`;
  if (editandoConfig) return;
  Object.entries(estado.config).forEach(([k, v]) => {
    const el = $("cf-" + k);
    if (el) el.value = v;
  });
}

// pintarReglasConfig() -> lista de reglas del grupo con botones de editar/borrar.
function pintarReglasConfig() {
  const reglas = estado.reglas || [];
  $("lista-reglas").innerHTML = reglas.length ? reglas.map((r, i) => `
    <div class="fila">
      <span class="num">${i + 1}</span>
      <span class="nombre">${esc(r.texto)}</span>
      <button class="icono" data-editar-regla="${r.id}" title="Editar regla">✏️</button>
      <button class="icono" data-borrar-regla="${r.id}" title="Borrar regla">🗑</button>
    </div>`).join("") : '<p class="vacio">Sin reglas. Agrega la primera.</p>';
}

// pintarReglamentoConfig() -> lista del reglamento. Si una regla está enlazada
// a un motivo, muestra el motivo y su valor vigente.
function pintarReglamentoConfig() {
  const lineas = estado.reglamento || [];
  $("lista-reglamento").innerHTML = lineas.length ? lineas.map((r, i) => {
    const motivo = r.motivo_id
      ? `<span class="etq morada">${esc(motivoCorto(r.motivo_texto))} · ${pesos(r.motivo_valor)}</span>`
      : "";
    return `
      <div class="fila">
        <span class="num">${i + 1}</span>
        <span class="nombre">${esc(r.texto)} ${motivo}</span>
        <button class="icono" data-editar-regla-multa="${r.id}" title="Editar regla">✏️</button>
        <button class="icono" data-borrar-regla-multa="${r.id}" title="Borrar regla">🗑</button>
      </div>`;
  }).join("") : '<p class="vacio">Sin reglas de multa. Agrega la primera.</p>';
  const sel = $("regla-multa-motivo");
  const actual = sel.value;
  sel.innerHTML = '<option value="">— Sin motivo —</option>'
    + (estado.motivos_multa || []).map((m) =>
      `<option value="${m.id}">${esc(motivoCorto(m.texto))} (${pesos(m.valor)})</option>`).join("");
  if (actual) sel.value = actual;
}

// pintarMotivosConfig() -> motivos de multa y su valor, editables desde Config.
function pintarMotivosConfig() {
  const motivos = estado.motivos_multa || [];
  $("lista-motivos-config").innerHTML = motivos.length ? motivos.map((m) => `
    <div class="fila">
      <span class="nombre">${esc(m.texto)} <span class="etq naranja">${pesos(m.valor)}</span></span>
      <button class="icono" data-editar-motivo-config="${m.id}" title="Editar motivo">✏️</button>
      <button class="icono" data-borrar-motivo-config="${m.id}" title="Borrar motivo">🗑</button>
    </div>`).join("") : '<p class="vacio">Sin motivos de multa.</p>';
}

// resetFormRegla()/resetFormReglaMulta()/resetFormMotivoConfig() -> cierran y
// limpian los formularios de edición de la pestaña Config.
function resetFormRegla() {
  editandoReglaId = null;
  $("regla-texto").value = "";
  $("btn-guardar-regla").textContent = "Guardar regla";
  $("form-regla").classList.add("oculto");
}
function resetFormReglaMulta() {
  editandoReglaMultaId = null;
  $("regla-multa-texto").value = "";
  $("regla-multa-motivo").value = "";
  $("btn-guardar-regla-multa").textContent = "Guardar regla";
  $("form-regla-multa").classList.add("oculto");
}
function resetFormMotivoConfig() {
  editandoMotivoConfigId = null;
  $("mc-motivo-texto").value = "";
  $("mc-motivo-valor").value = "";
  $("btn-guardar-motivo-config").textContent = "Guardar motivo";
  $("form-motivo-config").classList.add("oculto");
}

// ---------------------------------------------------------------- pestañas
// Permite cambiar entre las vistas de Nómina, Partidos, Multas, Jugadores y Configuración.
function activarTab(nombre) {
  const boton = document.querySelector(`.tabs button[data-tab="${nombre}"]`);
  if (!boton) nombre = "partidos";
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.remove("activa"));
  document.querySelector(`.tabs button[data-tab="${nombre}"]`).classList.add("activa");
  document.querySelectorAll(".tab").forEach((s) => s.classList.add("oculto"));
  document.querySelector(`#tab-${nombre}`).classList.remove("oculto");
  if (nombre === "canchas") pintarCanchasPestana();
  window.scrollTo({ top: 0 });
  localStorage.setItem("pestana", nombre);
}

document.querySelectorAll(".tabs button").forEach((b) => {
  b.addEventListener("click", () => activarTab(b.dataset.tab));
});

// --------------------------------------------------------- autocompletado
let temporizador = null;
$("buscar").addEventListener("input", () => {
  seleccionado = null;
  // Si cambia el nombre, el género elegido antes ya no aplica: se vuelve a pedir.
  $("a-genero").value = "";
  clearTimeout(temporizador);
  temporizador = setTimeout(buscarParticipantes, 140);
});
$("buscar").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    indiceActivo = Math.max(0, Math.min(sugerencias.length - 1,
      indiceActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerencias();
  } else if (e.key === "Enter") {
    if (indiceActivo >= 0 && sugerencias[indiceActivo]) elegir(sugerencias[indiceActivo]);
    else anotar();
  } else if (e.key === "Escape") {
    $("sugerencias").classList.add("oculto");
  }
});

// limpiarVoy("voy juan") -> "juan". Quita la palabra "voy" y el "invitado de"
// del texto del buscador, para mandar el nombre limpio al servidor.
const limpiarVoy = (t) =>
  t.replace(/^\s*(yo\s+)?voy\s*(\+|:|,)?\s*/i, "").replace(/\([^)]*\)/, "").trim();

async function buscarParticipantes() {
  const { resultados } = await api("/api/participantes?q="
    + encodeURIComponent(limpiarVoy($("buscar").value))
    + (partidoEnVista ? `&partido_id=${partidoEnVista}` : ""));
  sugerencias = resultados;
  indiceActivo = -1;
  pintarSugerencias();
}

// pintarSugerencias() -> dibuja la cajita con las sugerencias del autocompletado
// y resalta la que está seleccionada (indiceActivo).
function pintarSugerencias() {
  const caja = $("sugerencias");
  if (!sugerencias.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = sugerencias.map((s, n) => `
    <div data-n="${n}" class="${n === indiceActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}${s.anotado ? " · ya anotad@" : ""}${
        s.expulsado ? " · expulsad@" : ""}${s.deuda ? ` · debe ${pesos(s.deuda)}` : ""}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

$("sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegir(sugerencias[Number(div.dataset.n)]);
});

// elegir(s) -> el usuario eligió una sugerencia: se guarda como "seleccionado",
// se escribe su nombre en el buscador y se define su género.
function elegir(s) {
  seleccionado = s;
  $("buscar").value = s.nombre;
  $("a-genero").value = s.genero;
  $("sugerencias").classList.add("oculto");
}

document.addEventListener("click", (e) => {
  if (!e.target.closest(".autocompletar")) {
    $("sugerencias").classList.add("oculto");
    $("invitado-sugerencias").classList.add("oculto");
    $("m-jugador-sugerencias").classList.add("oculto");
    $("dn-nombre-sugerencias").classList.add("oculto");
    $("rr-sugerencias").classList.add("oculto");
    $("rr-invita-sugerencias").classList.add("oculto");
    $("perm-jugador-sugerencias").classList.add("oculto");
  }
});

$("a-quien").addEventListener("change", () => {
  $("campo-invita").classList.toggle("oculto", $("a-quien").value !== "invitado");
});

// ------------------------------------------- autocompletado de «invitado por»
// Igual que el buscador «voy», muestra los nombres de la lista de jugadores.
const normalizar = (s) =>
  (s || "").toString().toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, " ");

let invitadoSugerencias = [];
let invitadoActivo = -1;
let temporizadorInvita = null;

function buscarInvitadoPor() {
  const q = normalizar($("a-invita").value);
  const lista = estado.jugadores.filter((j) => j.activo);
  if (!q) {
    invitadoSugerencias = lista.slice(0, 10);
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    invitadoSugerencias = empieza.concat(contiene).slice(0, 10);
  }
  invitadoActivo = -1;
  pintarSugerenciasInvita();
}

function pintarSugerenciasInvita() {
  const caja = $("invitado-sugerencias");
  if (!invitadoSugerencias.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = invitadoSugerencias.map((s, n) => `
    <div data-n="${n}" class="${n === invitadoActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirInvita(s) {
  $("a-invita").value = s.nombre;
  $("invitado-sugerencias").classList.add("oculto");
}

$("a-invita").addEventListener("input", () => {
  clearTimeout(temporizadorInvita);
  temporizadorInvita = setTimeout(buscarInvitadoPor, 140);
});
$("a-invita").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    invitadoActivo = Math.max(0, Math.min(invitadoSugerencias.length - 1,
      invitadoActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasInvita();
  } else if (e.key === "Enter") {
    if (invitadoActivo >= 0 && invitadoSugerencias[invitadoActivo]) {
      e.preventDefault();
      elegirInvita(invitadoSugerencias[invitadoActivo]);
    }
  } else if (e.key === "Escape") {
    $("invitado-sugerencias").classList.add("oculto");
  }
});
$("invitado-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirInvita(invitadoSugerencias[Number(div.dataset.n)]);
});

// ------------------------------------------------------ anotar y acciones
// anotar(forzar) -> registra al jugador en el partido (lo dice el formulario
// "voy"): quién es, género, si es invitado y quién lo invitó, y a qué lista.
// Si el servidor rechaza (expulsado, sin cupo...) y "forzar" es false, pregunta
// a la directiva si quiere anotarlo igual (decisión de la directiva).
async function anotar(forzar = false) {
  const bruto = $("buscar").value.trim();
  if (!bruto) {
    aviso("Escribe el nombre de la persona que se va a anotar.", true);
    $("buscar").focus();
    return;
  }
  const genero = $("a-genero").value;
  if (!genero) {
    aviso("Selecciona el género antes de anotar.", true);
    $("a-genero").focus();
    return;
  }
  const cuerpo = {
    participante_id: seleccionado ? seleccionado.id : null,
    texto: seleccionado ? null : bruto,
    genero,
    miembro: $("a-quien").value !== "invitado",
    invitado_por: $("a-quien").value === "invitado" ? $("a-invita").value.trim() : "",
    lista: $("a-destino").value || null,
    forzar,
    partido_id: partidoEnVista,
  };
  if ($("a-quien").value === "invitado" && !cuerpo.invitado_por) {
    aviso("Escribe quién invitó a esta persona.", true);
    $("a-invita").focus();
    return;
  }
  try {
    const r = await api("/api/nomina", { method: "POST", body: cuerpo });
    $("buscar").value = "";
    $("a-invita").value = "";
    $("a-genero").value = "";        // el género vuelve a quedar en blanco
    $("a-quien").value = "";         // vuelve a "Miembro del grupo"
    $("campo-invita").classList.add("oculto");
    $("a-destino").value = "";  // siempre vuelve a "Automático (reglas)"
    seleccionado = null;
    aviso(`${r.nombre} anotad@ en ${r.lista === "nomina" ? "la nómina" : "lista de espera"}.`
      + (r.aviso ? " " + r.aviso : ""));
    await cargar();
  } catch (err) {
    if (/Regla 1|nómina está llena|expulsad|inactiv/i.test(err.message)
        && confirm(err.message + "\n\n¿Anotar igual (decisión de la directiva)?")) {
      await anotar(true);
      return;
    }
    aviso(err.message, true);
  }
}
$("btn-anotar").addEventListener("click", () => anotar());

// confirmarAgregarInvitado() -> muestra el modal de confirmación para meter a un
// invitado a la nómina antes del corte. Devuelve true si eligen "Agregar".
function confirmarAgregarInvitado() {
  return new Promise((resolver) => {
    const modal = $("modal-invitado");
    modal.classList.remove("oculto");
    const terminar = (ok) => {
      modal.classList.add("oculto");
      resolver(ok);
    };
    $("btn-agregar-invitado").onclick = () => terminar(true);
    $("btn-cancelar-invitado").onclick = () => terminar(false);
  });
}

// moverEnNomina(id, lista) -> mueve a alguien de nómina a espera o viceversa.
// Si es un invitado y el corte aún no pasó, primero pregunta a la directiva
// (modal "Agregar"/"Cancelar"); solo con "Agregar" se mete a la nómina.
async function moverEnNomina(id, lista) {
  try {
    await api(`/api/nomina/${id}/mover`, { method: "POST", body: { lista } });
  } catch (err) {
    if (lista === "nomina" && /corte de invitados/i.test(err.message)) {
      if (!(await confirmarAgregarInvitado())) return;
      await api(`/api/nomina/${id}/mover`, { method: "POST", body: { lista, forzar: true } });
      return;
    }
    throw err;
  }
}

// -------------------------------------------------------- acciones varias
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button");
  if (!b || !estado) return;
  const d = b.dataset;
  try {
    if (d.multaJugador) {
      abrirMultaNomina(d.multaJugador, d.multaNombre);
      return;
    } else if (d.reemplazar) {
      abrirReemplazo(d.reemplazar, d.reemplazarNombre);
      return;
    } else if (d.quitar) {
      const r = await api(`/api/nomina/${d.quitar}`, { method: "DELETE" });
      aviso(r.mensaje);
    } else if (d.mover) {
      await moverEnNomina(d.mover, d.lista);
    } else if (d.borrarPartido) {
      if (!confirm("¿Borrar este partido y su nómina?")) return;
      await api(`/api/partidos/${d.borrarPartido}`, { method: "DELETE" });
    } else if (d.borrarHistorial) {
      if (!confirm("¿Borrar este partido del historial?")) return;
      await api(`/api/partidos/${d.borrarHistorial}`, { method: "DELETE" });
    } else if (d.guardarPartido) {
      if (!confirm("¿Guardar este partido en el historial? Ya no aparecerá en la lista de partidos.")) return;
      await api(`/api/partidos/${d.guardarPartido}/guardar`, { method: "POST", body: {} });
    } else if (d.abrirNomina) {
      if (!confirm("¿Re abrir la nómina de este partido? Volverá a la lista de partidos y se podrá editar.")) return;
      await api(`/api/partidos/${d.abrirNomina}/abrir`, { method: "POST", body: {} });
      partidoEnVista = d.abrirNomina;
      guardarVistaSeleccionada();
      await cargar(partidoEnVista);
      document.querySelector('.tabs button[data-tab="nomina"]').click();
      return;
    } else if (d.editarHistorial) {
      const p = (estado.historial || []).find((x) => String(x.id) === d.editarHistorial);
      if (!p) return;
      $("n-fecha").value = p.fecha;
      $("n-hora").value = p.hora;
      $("n-cancha").value = p.cancha;
      $("n-ganancia").value = p.ganancia || "";
      editandoPartidoId = p.id;
      editandoPartidoDelHistorial = true;
      $("btn-crear-partido").textContent = "💾 Guardar cambios del partido";
      $("hint-partido-form").textContent = "Estás editando un partido del historial (se queda guardado). Guarda los cambios o cancela.";
      document.querySelector('.tabs button[data-tab="partidos"]').click();
      mostrarFormPartido();
      return;
    } else if (d.histPrev) {
      historialPagina = Math.max(1, historialPagina - 1);
      pintarHistorial();
      return;
    } else if (d.histNext) {
      historialPagina++;
      pintarHistorial();
      return;
    } else if (d.jugPrev) {
      jugadoresPagina = Math.max(1, jugadoresPagina - 1);
      pintarJugadores();
      return;
    } else if (d.jugNext) {
      jugadoresPagina++;
      pintarJugadores();
      return;
    } else if (d.permPrev) {
      permisosPagina = Math.max(1, permisosPagina - 1);
      pintarPermisos();
      return;
    } else if (d.permNext) {
      permisosPagina++;
      pintarPermisos();
      return;
    } else if (d.ctPrev) {
      ctPaginas[d.ctPrev] = Math.max(1, ctPaginas[d.ctPrev] - 1);
      pintarContabilidad();
      return;
    } else if (d.ctNext) {
      ctPaginas[d.ctNext]++;
      pintarContabilidad();
      return;
    } else if (d.donacionesPrev) {
      donacionesPagina = Math.max(1, donacionesPagina - 1);
      pintarDonaciones();
      return;
    } else if (d.donacionesNext) {
      donacionesPagina++;
      pintarDonaciones();
      return;
    } else if (d.canchasPrev) {
      canchasPagina = Math.max(1, canchasPagina - 1);
      pintarCanchasPestana();
      return;
    } else if (d.canchasNext) {
      canchasPagina++;
      pintarCanchasPestana();
      return;
    } else if (d.verPartido) {
      partidoEnVista = d.verPartido;
      guardarVistaSeleccionada();
      await cargar(partidoEnVista);
      document.querySelector('.tabs button[data-tab="nomina"]').click();
      return;
    } else if (d.usarPartido) {
      await api(`/api/partidos/${d.usarPartido}/usar`, { method: "POST", body: {} });
      partidoEnVista = d.usarPartido;
      guardarVistaSeleccionada();
      await cargar(partidoEnVista);
      document.querySelector('.tabs button[data-tab="nomina"]').click();
      return;
    } else if (d.editarPartido) {
      const p = estado.partidos.find((x) => String(x.id) === d.editarPartido);
      if (!p) return;
      $("n-fecha").value = p.fecha;
      $("n-hora").value = p.hora;
      $("n-cancha").value = p.cancha;
      $("n-ganancia").value = p.ganancia || "";
      editandoPartidoId = p.id;
      $("btn-crear-partido").textContent = "💾 Guardar cambios del partido";
      $("hint-partido-form").textContent = "Estás editando el partido guardado. Guarda los cambios o cancela.";
      document.querySelector('.tabs button[data-tab="partidos"]').click();
      mostrarFormPartido();
      return;
    } else if (d.pagar) {
      await api(`/api/multas/${d.pagar}/pagar`, { method: "POST" });
    } else if (d.multasPrev) {
      multasPaginas[d.multasPrev] = Math.max(1, multasPaginas[d.multasPrev] - 1);
      pintarMultas();
      return;
    } else if (d.multasNext) {
      multasPaginas[d.multasNext]++;
      pintarMultas();
      return;
    } else if (d.toggleExpulsados) {
      multasExpulsadosAbiertas = !multasExpulsadosAbiertas;
      $("lista-expulsados").classList.toggle("oculto", !multasExpulsadosAbiertas);
      const btn = document.querySelector("[data-toggle-expulsados]");
      if (btn) btn.textContent = multasExpulsadosAbiertas ? "Ocultar" : "Ver";
      return;
    } else if (d.toggleMultas) {
      multasActivasAbiertas = !multasActivasAbiertas;
      $("lista-multas-activas").classList.toggle("oculto", !multasActivasAbiertas);
      const btn = document.querySelector("[data-toggle-multas]");
      if (btn) btn.textContent = multasActivasAbiertas ? "Ocultar" : "Ver";
      return;
    } else if (d.togglePagadas) {
      multasPagadasAbiertas = !multasPagadasAbiertas;
      $("lista-multas-pagadas").classList.toggle("oculto", !multasPagadasAbiertas);
      const btn = document.querySelector("[data-toggle-pagadas]");
      if (btn) btn.textContent = multasPagadasAbiertas ? "Ocultar" : "Ver";
      return;
    } else if (d.abonar) {
      const monto = prompt("¿Cuánto abona?", "1000");
      if (!monto) return;
      await api(`/api/multas/${d.abonar}/abonar`, { method: "POST", body: { abono: monto } });
    } else if (d.borrarMulta) {
      if (!confirm("¿Borrar esta multa?")) return;
      await api(`/api/multas/${d.borrarMulta}`, { method: "DELETE" });
    } else if (d.editarDonacion) {
      const don = estado.donaciones.find((x) => String(x.id) === d.editarDonacion);
      if (!don) return;
      abrirEditarDonacion(don);
      return;
    } else if (d.borrarDonacion) {
      if (!confirm("¿Borrar esta donación?")) return;
      await api(`/api/donaciones/${d.borrarDonacion}`, { method: "DELETE" });
    } else if (d.editarMotivo) {
      const mot = estado.motivos_multa.find((x) => String(x.id) === d.editarMotivo);
      if (!mot) return;
      editandoMotivoId = mot.id;
      abrirFormMotivo(mot);
      return;
    } else if (d.borrarMotivo) {
      if (!confirm("¿Borrar este motivo de multa?")) return;
      await api(`/api/motivos/${d.borrarMotivo}`, { method: "DELETE" });
    } else if (d.editarCancha) {
      const cancha = (estado.canchas || []).find((x) => String(x.id) === d.editarCancha);
      if (!cancha) return;
      const enNomina = !!(e.target.closest("#card-cancha-nomina"));
      const enPestana = !!(e.target.closest("#card-cancha-pestana"));
      editandoCanchaId = cancha.id;
      if (enNomina) {
        $("c-cancha-nomina").value = cancha.nombre;
        $("btn-guardar-cancha-nomina").textContent = "💾 Guardar cambios";
        $("card-cancha-nomina").classList.remove("oculto");
        $("card-cancha-nomina").style.display = "";
        $("c-cancha-nomina").focus();
      } else if (enPestana) {
        $("c-cancha-pestana").value = cancha.nombre;
        $("btn-guardar-cancha-pestana").textContent = "💾 Guardar cambios";
        $("c-cancha-pestana").focus();
      } else {
        $("c-cancha-nueva").value = cancha.nombre;
        $("btn-guardar-cancha").textContent = "💾 Guardar cambios";
        $("card-cancha-nueva").classList.remove("oculto");
        $("c-cancha-nueva").focus();
      }
    } else if (d.borrarCancha) {
      if (!confirm("¿Borrar esta cancha?")) return;
      await api(`/api/canchas/${d.borrarCancha}`, { method: "DELETE" });
      pintarCanchas();
      pintarCanchasNomina();
      pintarCanchasPestana();
    } else if (d.sacarGrupo) {
      if (!confirm("¿Sacar del grupo por no pagar al plazo y pasar sus multas a Eliminados?")) return;
      await api(`/api/jugadores/${d.sacarGrupo}`, { method: "POST", body: { expulsado: 1 } });
    } else if (d.reintegrar) {
      if (!confirm("¿Reintegrar a este jugador al grupo?")) return;
      await api(`/api/jugadores/${d.reintegrar}`, { method: "POST", body: { expulsado: 0 } });
    } else if (d.editarMulta) {
      const m = estado.multas.find((x) => String(x.id) === d.editarMulta);
      if (!m) return;
      abrirEditarMulta(m);
      return;
    } else if (d.editarJugador) {
      const j = estado.jugadores.find((x) => String(x.id) === d.editarJugador);
      const nombre = prompt("Nombre del jugador:", j.nombre);
      if (!nombre) return;
      await api(`/api/jugadores/${d.editarJugador}`, { method: "POST", body: { nombre } });
    } else if (d.activo) {
      await api(`/api/jugadores/${d.activo}`, { method: "POST", body: { activo: d.valor } });
    } else if (d.expulsado) {
      await api(`/api/jugadores/${d.expulsado}`, { method: "POST", body: { expulsado: d.valor } });
    } else if (d.borrarJugador) {
      if (!confirm("¿Borrar este jugador y su historial?")) return;
      await api(`/api/jugadores/${d.borrarJugador}`, { method: "DELETE" });
    } else if (d.editarPermiso) {
      const p = (estado.permisos || []).find((x) => String(x.id) === d.editarPermiso);
      if (!p) return;
      editandoPermisoId = p.id;
      permJugadorId = p.participante_id;
      $("perm-jugador").value = p.nombre;
      $("perm-motivo").value = p.motivo;
      $("btn-agregar-permiso").textContent = "💾 Guardar cambios";
      $("btn-cancelar-permiso").classList.remove("oculto");
      $("perm-jugador-sugerencias").classList.add("oculto");
      $("perm-motivo").focus();
      return;
    } else if (d.borrarPermiso) {
      if (!confirm("¿Quitar este permiso? El jugador vuelve a contar como disponible.")) return;
      await api(`/api/permisos/${d.borrarPermiso}`, { method: "DELETE" });
      if (String(editandoPermisoId) === d.borrarPermiso) resetFormPermiso();
    } else if (d.editarRegla) {
      const r = (estado.reglas || []).find((x) => String(x.id) === d.editarRegla);
      if (!r) return;
      editandoReglaId = r.id;
      $("regla-texto").value = r.texto;
      $("btn-guardar-regla").textContent = "💾 Guardar cambios";
      $("form-regla").classList.remove("oculto");
      $("regla-texto").focus();
      return;
    } else if (d.borrarRegla) {
      if (!confirm("¿Borrar esta regla del grupo?")) return;
      await api(`/api/reglas/${d.borrarRegla}`, { method: "DELETE" });
      if (String(editandoReglaId) === d.borrarRegla) resetFormRegla();
    } else if (d.editarReglaMulta) {
      const r = (estado.reglamento || []).find((x) => String(x.id) === d.editarReglaMulta);
      if (!r) return;
      editandoReglaMultaId = r.id;
      $("regla-multa-texto").value = r.texto;
      $("regla-multa-motivo").value = r.motivo_id || "";
      $("btn-guardar-regla-multa").textContent = "💾 Guardar cambios";
      $("form-regla-multa").classList.remove("oculto");
      $("regla-multa-texto").focus();
      return;
    } else if (d.borrarReglaMulta) {
      if (!confirm("¿Borrar esta regla del reglamento?")) return;
      await api(`/api/reglamento/${d.borrarReglaMulta}`, { method: "DELETE" });
      if (String(editandoReglaMultaId) === d.borrarReglaMulta) resetFormReglaMulta();
    } else if (d.editarMotivoConfig) {
      const m = (estado.motivos_multa || []).find((x) => String(x.id) === d.editarMotivoConfig);
      if (!m) return;
      editandoMotivoConfigId = m.id;
      $("mc-motivo-texto").value = m.texto;
      $("mc-motivo-valor").value = m.valor;
      $("btn-guardar-motivo-config").textContent = "💾 Guardar cambios";
      $("form-motivo-config").classList.remove("oculto");
      $("mc-motivo-texto").focus();
      return;
    } else if (d.borrarMotivoConfig) {
      if (!confirm("¿Borrar este motivo de multa? También se borra su regla automática del reglamento.")) return;
      await api(`/api/motivos/${d.borrarMotivoConfig}`, { method: "DELETE" });
      if (String(editandoMotivoConfigId) === d.borrarMotivoConfig) resetFormMotivoConfig();
    } else {
      return;
    }
    await cargar();
  } catch (err) {
    aviso(err.message, true);
    alert(err.message);
  }
});

// ---------------------------------------------------------------- partido
$("btn-editar-partido").addEventListener("click", () => {
  if (!estado.partido) return;
  $("p-fecha").value = estado.partido.fecha;
  $("p-hora").value = estado.partido.hora;
  $("p-cancha").value = estado.partido.cancha;
  $("p-ganancia").value = estado.partido.ganancia || "";
  $("form-partido").classList.remove("oculto");
});
$("btn-cancelar-partido").addEventListener("click", () =>
  $("form-partido").classList.add("oculto"));
$("btn-guardar-partido").addEventListener("click", async () => {
  if (!estado.partido) return;
  await api(`/api/partidos/${estado.partido.id}/editar`, {
    method: "POST",
    body: { fecha: $("p-fecha").value, hora: $("p-hora").value, cancha: $("p-cancha").value, ganancia: $("p-ganancia").value },
  });
  $("form-partido").classList.add("oculto");
  await cargar();
});
$("btn-nuevo-partido").addEventListener("click", () => {
  cancelarEdicionPartido();
  document.querySelector('.tabs button[data-tab="partidos"]').click();
  mostrarFormPartido();
});

// mostrarFormPartido() -> despliega la tarjeta de crear/editar partido.
function mostrarFormPartido() {
  $("card-crear-partido").classList.remove("oculto");
  $("n-fecha").focus();
}

// cancelarEdicionPartido() -> deja los campos de crear/editar partido en blanco
// y restaura el botón a "Guardar".
function cancelarEdicionPartido() {
  editandoPartidoId = null;
  editandoPartidoDelHistorial = false;
  $("n-fecha").value = "";
  $("n-hora").value = "";
  $("n-cancha").value = "";
  $("n-ganancia").value = "";
  $("btn-crear-partido").textContent = "Guardar";
  $("card-crear-partido").classList.add("oculto");
  $("hint-partido-form").textContent = "La fecha, la hora y la cancha son obligatorias para crear el partido. La ganancia es opcional y se registra después de jugarse el partido.";
}
$("btn-cancelar-partido-top").addEventListener("click", cancelarEdicionPartido);
$("btn-nuevo-partido-top").addEventListener("click", () => {
  const card = $("card-crear-partido");
  if (card.classList.contains("oculto")) {
    cancelarEdicionPartido();
    mostrarFormPartido();
  } else {
    card.classList.add("oculto");
  }
});

// ---------------------------------------------------------- cancha nueva
let editandoCanchaId = null;

// resetFormCancha() -> deja el formulario de cancha en blanco y en modo alta.
function resetFormCancha() {
  editandoCanchaId = null;
  $("c-cancha-nueva").value = "";
  $("btn-guardar-cancha").textContent = "Guardar cancha";
}

// abrirFormCancha() -> muestra el panel de gestión (formulario + listado).
function abrirFormCancha() {
  resetFormCancha();
  $("card-cancha-nueva").classList.remove("oculto");
  $("c-cancha-nueva").focus();
}
$("btn-nuevo-cancha").addEventListener("click", abrirFormCancha);

// Card de canchas en pestaña NÓMINA (editar partido).
function resetFormCanchaNomina() {
  editandoCanchaId = null;
  $("c-cancha-nomina").value = "";
  $("btn-guardar-cancha-nomina").textContent = "Guardar cancha";
}
function abrirFormCanchaNomina() {
  resetFormCanchaNomina();
  $("card-cancha-nomina").classList.remove("oculto");
  $("card-cancha-nomina").style.display = "";
  $("c-cancha-nomina").focus();
  pintarCanchasNomina();
}
$("btn-editar-partido-cancha").addEventListener("click", abrirFormCanchaNomina);
$("btn-cancelar-cancha-nomina").addEventListener("click", () => {
  resetFormCanchaNomina();
  $("card-cancha-nomina").classList.add("oculto");
  $("card-cancha-nomina").style.display = "none";
});
$("btn-guardar-cancha-nomina").addEventListener("click", async () => {
  const nombre = $("c-cancha-nomina").value.trim();
  if (!nombre) { alert("Escribe el nombre de la cancha"); return; }
  try {
    if (editandoCanchaId) {
      await api(`/api/canchas/${editandoCanchaId}/editar`, { method: "POST", body: { nombre } });
    } else {
      const r = await api("/api/canchas", { method: "POST", body: { nombre } });
      if (r.id) estado.canchas.push({ id: r.id, nombre: r.cancha });
      $("p-cancha").value = nombre;
      $("p-cancha").dispatchEvent(new Event("input"));
    }
    $("card-cancha-nomina").classList.add("oculto");
    $("card-cancha-nomina").style.display = "none";
    resetFormCanchaNomina();
    pintarCanchas();
    pintarCanchasPestana();
    aviso(`Cancha "${nombre}" guardada.`);
  } catch (err) {
    alert(err.message);
  }
});

// Card de canchas en pestaña CANCHAS.
function resetFormCanchaPestana() {
  editandoCanchaId = null;
  $("c-cancha-pestana").value = "";
  $("btn-guardar-cancha-pestana").textContent = "Guardar cancha";
}
$("btn-cancelar-cancha-pestana").addEventListener("click", () => {
  resetFormCanchaPestana();
});
$("btn-guardar-cancha-pestana").addEventListener("click", async () => {
  const nombre = $("c-cancha-pestana").value.trim();
  if (!nombre) { alert("Escribe el nombre de la cancha"); return; }
  try {
    if (editandoCanchaId) {
      await api(`/api/canchas/${editandoCanchaId}/editar`, { method: "POST", body: { nombre } });
    } else {
      const r = await api("/api/canchas", { method: "POST", body: { nombre } });
      if (r.id) estado.canchas.push({ id: r.id, nombre: r.cancha });
    }
    resetFormCanchaPestana();
    pintarCanchas();
    pintarCanchasNomina();
    pintarCanchasPestana();
    aviso(`Cancha "${nombre}" guardada.`);
  } catch (err) {
    alert(err.message);
  }
});
$("btn-ver-historial").addEventListener("click", () => {
  const card = $("card-historial");
  card.classList.toggle("oculto");
  pintarHistorial();
  $("btn-ver-historial").textContent = card.classList.contains("oculto") ? "Ver" : "Ocultar";
});
$("h-buscar").addEventListener("input", () => {
  clearTimeout(historialTemporizador);
  historialTemporizador = setTimeout(() => {
    historialPagina = 1;
    historialBusqueda = normalizar($("h-buscar").value);
    pintarHistorial();
  }, 140);
});
$("btn-hist-eliminar-todo").addEventListener("click", async () => {
  if (!confirm("¿Eliminar TODO el historial de partidos? Esta acción no se puede deshacer.")) return;
  const r = await api("/api/partidos/historial", { method: "DELETE", body: {} });
  $("h-buscar").value = "";
  historialBusqueda = "";
  await cargar();
  $("card-historial").classList.remove("oculto");
  $("btn-ver-historial").textContent = "Ocultar";
  aviso(`Historial eliminado (${r.borrados || 0} partidos).`);
});
$("btn-hist-eliminar-anio").addEventListener("click", () => {
  $("form-hist-corte").classList.add("oculto");
  const form = $("form-hist-anio");
  form.classList.toggle("oculto");
  if (!form.classList.contains("oculto")) $("hist-anio").focus();
});
$("btn-hist-cancelar-anio").addEventListener("click", () =>
  $("form-hist-anio").classList.add("oculto"));
$("btn-hist-borrar-anio").addEventListener("click", async () => {
  const anio = $("hist-anio").value.trim();
  if (!/^\d{4}$/.test(anio)) { alert("Escribe un año de 4 dígitos (ej: 2026)"); return; }
  if (!confirm(`¿Eliminar del historial todo lo del año ${anio}?`)) return;
  const r = await api("/api/partidos/historial", { method: "DELETE", body: { anio } });
  $("hist-anio").value = "";
  $("form-hist-anio").classList.add("oculto");
  await cargar();
  $("card-historial").classList.remove("oculto");
  $("btn-ver-historial").textContent = "Ocultar";
  aviso(`Se eliminaron ${r.borrados || 0} partidos de ${anio}.`);
});
$("btn-hist-eliminar-corte").addEventListener("click", () => {
  $("form-hist-anio").classList.add("oculto");
  const form = $("form-hist-corte");
  form.classList.toggle("oculto");
});
$("btn-hist-cancelar-corte").addEventListener("click", () =>
  $("form-hist-corte").classList.add("oculto"));
$("btn-hist-borrar-corte").addEventListener("click", async () => {
  const desde = $("hist-desde").value;
  const hasta = $("hist-hasta").value;
  if (!desde || !hasta) { alert("Debes seleccionar tanto la fecha 'Desde' como la fecha 'Hasta'"); return; }
  if (!confirm(`¿Eliminar del historial los partidos del ${desde} al ${hasta}?`)) return;
  const r = await api("/api/partidos/historial", { method: "DELETE", body: { desde, hasta } });
  $("hist-desde").value = "";
  $("hist-hasta").value = "";
  $("form-hist-corte").classList.add("oculto");
  await cargar();
  $("card-historial").classList.remove("oculto");
  $("btn-ver-historial").textContent = "Ocultar";
  aviso(`Se eliminaron ${r.borrados || 0} partidos del corte seleccionado.`);
});
$("btn-cancelar-cancha").addEventListener("click", () => {
  resetFormCancha();
  $("card-cancha-nueva").classList.add("oculto");
});
$("btn-guardar-cancha").addEventListener("click", async () => {
  const nombre = $("c-cancha-nueva").value.trim();
  if (!nombre) { alert("Escribe el nombre de la cancha"); return; }
  try {
    if (editandoCanchaId) {
      await api(`/api/canchas/${editandoCanchaId}/editar`, { method: "POST", body: { nombre } });
    } else {
      const r = await api("/api/canchas", { method: "POST", body: { nombre } });
      if (r.id) {
        estado.canchas.push({ id: r.id, nombre: r.cancha });
      }
      pintarCanchas();
      pintarCanchasNomina();
      if (editandoPartidoId) {
        $("p-cancha").value = nombre;
        $("p-cancha").dispatchEvent(new Event("input"));
      } else {
        $("n-cancha").value = nombre;
        $("n-cancha").dispatchEvent(new Event("input"));
      }
    }
    $("card-cancha-nueva").classList.add("oculto");
    resetFormCancha();
  } catch (err) {
    alert(err.message);
  }
});

$("btn-crear-partido").addEventListener("click", async () => {
  if (!$("n-fecha").value) { alert("Selecciona la fecha del partido"); return; }
  if (!$("n-hora").value) { alert("Selecciona la hora del partido"); return; }
  if (!$("n-cancha").value.trim()) { alert("Escribe la cancha del partido"); return; }
  try {
    const ganancia = $("n-ganancia").value;
    if (editandoPartidoId) {
      const endpoint = editandoPartidoDelHistorial ? "editar_campos" : "editar";
      await api(`/api/partidos/${editandoPartidoId}/${endpoint}`, {
        method: "POST",
        body: { fecha: $("n-fecha").value, hora: $("n-hora").value, cancha: $("n-cancha").value, ganancia: ganancia },
      });
      cancelarEdicionPartido();
      await cargar();
      document.querySelector('.tabs button[data-tab="partidos"]').click();
    } else {
      const r = await api("/api/partidos", {
        method: "POST",
        body: { fecha: $("n-fecha").value, hora: $("n-hora").value, cancha: $("n-cancha").value, ganancia: ganancia },
      });
      cancelarEdicionPartido();
      partidoEnVista = r.id;
      guardarVistaSeleccionada();
      await cargar(partidoEnVista);
      document.querySelector('.tabs button[data-tab="nomina"]').click();
    }
  } catch (err) {
    alert(err.message);
  }
});

let multaNominaJugadorId = null;
let multaNominaJugadorNombre = "";

function pintarMotivosMultaNomina(seleccionarTexto = "") {
  $("mn-motivo").innerHTML = '<option value="">— Elegir motivo —</option>'
    + (estado.motivos_multa || []).map((m) =>
      `<option value="${m.valor}" data-texto="${esc(m.texto)}">${esc(motivoCorto(m.texto))} (${pesos(m.valor)})</option>`).join("");
  if (seleccionarTexto) {
    const buscado = seleccionarTexto.trim().toLowerCase();
    const indice = [...$("mn-motivo").options].findIndex((o) =>
      (o.dataset.texto || "").trim().toLowerCase() === buscado);
    if (indice >= 0) $("mn-motivo").selectedIndex = indice;
  }
}

function abrirMultaNomina(pid, nombre) {
  multaNominaJugadorId = pid;
  multaNominaJugadorNombre = nombre || "Jugador";
  $("mn-jugador-nombre").textContent = multaNominaJugadorNombre;
  pintarMotivosMultaNomina();
  $("mn-motivo").selectedIndex = 0;
  $("mn-fecha").value = new Date().toISOString().slice(0, 10);
  $("mn-abono").value = 0;
  $("mn-plazo").value = "";
  $("mn-form-motivo").classList.add("oculto");
  $("mn-motivo-nuevo").value = "";
  $("mn-motivo-nuevo-valor").value = "";
  $("modal-multa-nomina").classList.remove("oculto");
  $("mn-motivo").focus();
}

function cerrarMultaNomina() {
  $("modal-multa-nomina").classList.add("oculto");
  multaNominaJugadorId = null;
  multaNominaJugadorNombre = "";
  $("mn-motivo").selectedIndex = 0;
  $("mn-abono").value = 0;
  $("mn-plazo").value = "";
  $("mn-form-motivo").classList.add("oculto");
  $("mn-motivo-nuevo").value = "";
  $("mn-motivo-nuevo-valor").value = "";
}

$("mn-cancelar").addEventListener("click", cerrarMultaNomina);

$("mn-nuevo-motivo").addEventListener("click", () => {
  $("mn-form-motivo").classList.remove("oculto");
  $("mn-motivo-nuevo").focus();
});

$("mn-cancelar-motivo").addEventListener("click", () => {
  $("mn-form-motivo").classList.add("oculto");
  $("mn-motivo-nuevo").value = "";
  $("mn-motivo-nuevo-valor").value = "";
});

$("mn-guardar-motivo").addEventListener("click", async () => {
  const texto = $("mn-motivo-nuevo").value.trim();
  const valor = Number($("mn-motivo-nuevo-valor").value);
  if (!texto) {
    alert("Escribe el motivo de la multa");
    return;
  }
  if (!valor || valor <= 0) {
    alert("El valor del motivo debe ser mayor a 0");
    return;
  }
  try {
    await api("/api/motivos", { method: "POST", body: { texto, valor } });
    $("mn-form-motivo").classList.add("oculto");
    $("mn-motivo-nuevo").value = "";
    $("mn-motivo-nuevo-valor").value = "";
    estado = await api("/api/estado" + (partidoEnVista ? `?id=${partidoEnVista}` : ""));
    pintarMultas();
    pintarMotivosMultaNomina(texto);
    $("mn-motivo").focus();
  } catch (err) {
    alert(err.message);
  }
});

$("mn-guardar").addEventListener("click", async () => {
  const opMotivo = $("mn-motivo").selectedOptions[0];
  const motivo = opMotivo && opMotivo.dataset.texto ? opMotivo.dataset.texto : "";
  const valor = opMotivo && opMotivo.value ? opMotivo.value : 0;
  const fecha = $("mn-fecha").value;
  if (!multaNominaJugadorId) {
    alert("No se identificó el jugador de la multa");
    return;
  }
  if (!motivo) {
    alert("Selecciona el motivo de la multa");
    return;
  }
  if (!fecha) {
    alert("Selecciona la fecha de la multa");
    return;
  }
  try {
    await api("/api/multas", {
      method: "POST",
      body: {
        participante_id: multaNominaJugadorId,
        fecha,
        valor,
        abono: $("mn-abono").value,
        motivo,
        plazo: $("mn-plazo").value,
      },
    });
    const nombre = multaNominaJugadorNombre;
    cerrarMultaNomina();
    await cargar(partidoEnVista);
    aviso(`Multa registrada a ${nombre}.`);
  } catch (err) {
    alert(err.message);
  }
});

// --------------------------------------------------- reemplazar en la nómina
// Reemplaza a una persona anotada (nómina o espera) por otra sin mover el
// puesto ni disparar la regla 3 (la lista de espera no se toca).
let reemplazoId = null;
let reemplazoSugerencias = [];
let reemplazoActivo = -1;
let reemplazoSeleccionado = null;
let reemplazoTemporizador = null;
let rrInvitaSugerencias = [];
let rrInvitaActivo = -1;
let rrInvitaTemporizador = null;

function abrirReemplazo(id, nombre) {
  reemplazoId = id;
  reemplazoSugerencias = [];
  reemplazoActivo = -1;
  reemplazoSeleccionado = null;
  $("rr-actual").textContent = nombre || "—";
  $("rr-buscar").value = "";
  $("rr-genero").value = "";
  $("rr-quien").value = "";
  $("rr-invita").value = "";
  $("rr-campo-invita").classList.add("oculto");
  $("rr-sugerencias").classList.add("oculto");
  $("rr-invita-sugerencias").classList.add("oculto");
  rrInvitaSugerencias = [];
  rrInvitaActivo = -1;
  $("rr-error").classList.add("oculto");
  $("modal-reemplazo").classList.remove("oculto");
  $("rr-buscar").focus();
}

function cerrarReemplazo() {
  $("modal-reemplazo").classList.add("oculto");
  reemplazoId = null;
  reemplazoSugerencias = [];
  reemplazoActivo = -1;
  reemplazoSeleccionado = null;
  $("rr-sugerencias").classList.add("oculto");
  $("rr-invita-sugerencias").classList.add("oculto");
  rrInvitaSugerencias = [];
  rrInvitaActivo = -1;
}

async function buscarReemplazo() {
  const q = $("rr-buscar").value.trim();
  if (!q) {
    reemplazoSugerencias = [];
    pintarSugerenciasReemplazo();
    return;
  }
  try {
    const { resultados } = await api("/api/participantes?q=" + encodeURIComponent(q)
      + (partidoEnVista ? `&partido_id=${partidoEnVista}` : ""));
    reemplazoSugerencias = resultados.filter((s) => !s.anotado);
  } catch {
    reemplazoSugerencias = [];
  }
  reemplazoActivo = -1;
  pintarSugerenciasReemplazo();
}

function pintarSugerenciasReemplazo() {
  const caja = $("rr-sugerencias");
  if (!reemplazoSugerencias.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = reemplazoSugerencias.map((s, n) => `
    <div data-n="${n}" class="${n === reemplazoActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}${s.expulsado ? " · expulsad@" : ""}${
        s.deuda ? ` · debe ${pesos(s.deuda)}` : ""}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirReemplazo(s) {
  reemplazoSeleccionado = s;
  $("rr-buscar").value = s.nombre;
  $("rr-genero").value = s.genero;
  $("rr-sugerencias").classList.add("oculto");
  $("rr-buscar").focus();
}

// Autocompletado de «Invitad@ por» dentro del modal de reemplazo: igual que el
// que usa el formulario «voy», muestra los jugadores del grupo al escribir.
function buscarInvitadoReemplazo() {
  const q = normalizar($("rr-invita").value);
  const lista = estado.jugadores.filter((j) => j.activo);
  if (!q) {
    rrInvitaSugerencias = lista.slice(0, 10);
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    rrInvitaSugerencias = empieza.concat(contiene).slice(0, 10);
  }
  rrInvitaActivo = -1;
  pintarSugerenciasInvitaReemplazo();
}

function pintarSugerenciasInvitaReemplazo() {
  const caja = $("rr-invita-sugerencias");
  if (!rrInvitaSugerencias.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = rrInvitaSugerencias.map((s, n) => `
    <div data-n="${n}" class="${n === rrInvitaActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirInvitaReemplazo(s) {
  $("rr-invita").value = s.nombre;
  $("rr-invita-sugerencias").classList.add("oculto");
}

$("rr-invita").addEventListener("input", () => {
  clearTimeout(rrInvitaTemporizador);
  rrInvitaTemporizador = setTimeout(buscarInvitadoReemplazo, 140);
});
$("rr-invita").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    rrInvitaActivo = Math.max(0, Math.min(rrInvitaSugerencias.length - 1,
      rrInvitaActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasInvitaReemplazo();
  } else if (e.key === "Enter") {
    if (rrInvitaActivo >= 0 && rrInvitaSugerencias[rrInvitaActivo]) {
      e.preventDefault();
      elegirInvitaReemplazo(rrInvitaSugerencias[rrInvitaActivo]);
    }
  } else if (e.key === "Escape") {
    $("rr-invita-sugerencias").classList.add("oculto");
  }
});
$("rr-invita-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirInvitaReemplazo(rrInvitaSugerencias[Number(div.dataset.n)]);
});

async function guardarReemplazo(forzar = false) {
  const bruto = $("rr-buscar").value.trim();
  const error = (texto) => {
    $("rr-error").textContent = texto;
    $("rr-error").classList.remove("oculto");
  };
  $("rr-error").classList.add("oculto");
  if (!bruto) { error("Escribe el nombre de quien va a reemplazar."); $("rr-buscar").focus(); return; }
  const cuerpo = {
    participante_id: reemplazoSeleccionado ? reemplazoSeleccionado.id : null,
    nombre: reemplazoSeleccionado ? null : bruto,
    genero: $("rr-genero").value,
    miembro: $("rr-quien").value !== "invitado",
    invitado_por: $("rr-quien").value === "invitado" ? $("rr-invita").value.trim() : "",
    forzar,
  };
  if (!reemplazoSeleccionado && !cuerpo.genero) {
    error("Selecciona el género de la persona nueva.");
    $("rr-genero").focus();
    return;
  }
  try {
    const r = await api(`/api/nomina/${reemplazoId}/reemplazar`, { method: "POST", body: cuerpo });
    cerrarReemplazo();
    aviso(r.mensaje);
    await cargar(partidoEnVista);
  } catch (err) {
    if (/cupo|expulsad|inactiv|corte de invitados/i.test(err.message)
        && confirm(err.message + "\n\n¿Reemplazar igual (decisión de la directiva)?")) {
      await guardarReemplazo(true);
      return;
    }
    error(err.message);
  }
}

$("rr-buscar").addEventListener("input", () => {
  reemplazoSeleccionado = null;
  $("rr-genero").value = "";
  clearTimeout(reemplazoTemporizador);
  reemplazoTemporizador = setTimeout(buscarReemplazo, 140);
});
$("rr-buscar").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    reemplazoActivo = Math.max(0, Math.min(reemplazoSugerencias.length - 1,
      reemplazoActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasReemplazo();
  } else if (e.key === "Enter") {
    if (reemplazoActivo >= 0 && reemplazoSugerencias[reemplazoActivo]) {
      e.preventDefault();
      elegirReemplazo(reemplazoSugerencias[reemplazoActivo]);
    } else {
      guardarReemplazo();
    }
  } else if (e.key === "Escape") {
    $("rr-sugerencias").classList.add("oculto");
  }
});
$("rr-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirReemplazo(reemplazoSugerencias[Number(div.dataset.n)]);
});
$("rr-quien").addEventListener("change", () => {
  $("rr-campo-invita").classList.toggle("oculto", $("rr-quien").value !== "invitado");
});
$("rr-guardar").addEventListener("click", () => guardarReemplazo());
$("rr-cancelar").addEventListener("click", cerrarReemplazo);

// ---------------------------------------------------------- editar multas
let editandoMultaId = null;  // id de la multa que se está editando (null = nueva)
let multaJugadorId = null;   // id del jugador de la multa (lo elige el autocompletado)
let multaValorOriginal = null;  // valor guardado de la multa en edición

// abrirEditarMulta(m) -> llena el formulario con los datos de una multa
// existente para poder modificarla.
function abrirEditarMulta(m) {
  editandoMultaId = m.id;
  multaValorOriginal = m.valor;
  const mot = (m.motivo || "").trim();
  const coincide = [...$("m-motivo-comun").options].find((o) =>
    o.dataset.texto && o.dataset.texto.trim().toLowerCase() === mot.toLowerCase());
  $("m-motivo-comun").value = coincide ? coincide.value : "";
  $("m-abono").value = m.abono || 0;
  $("m-fecha").value = m.fecha;
  $("m-plazo").value = m.plazo || "";
  $("btn-guardar-multa").textContent = "💾 Guardar cambios de la multa";
  $("card-registrar-multa").classList.remove("oculto");
  multaJugadorId = m.participante_id || null;
  $("m-jugador").value = m.nombre || "";
  window.scrollTo({ top: 0 });
}

// cerrarEditarMulta() -> vuelve el formulario de multas al modo "Registrar nueva".
function cerrarEditarMulta() {
  editandoMultaId = null;
  multaJugadorId = null;
  multaValorOriginal = null;
  $("btn-guardar-multa").textContent = "Guardar";
  $("m-motivo-comun").value = "";
}

// limpiarFormMotivo() -> deja en blanco el formulario de motivos de multa.
function limpiarFormMotivo() {
  editandoMotivoId = null;
  $("m-motivo-nuevo").value = "";
  $("m-motivo-nuevo-valor").value = "";
  $("btn-guardar-motivo").textContent = "Guardar motivo";
  $("card-motivos-personalizados").classList.add("oculto");
}
// abrirFormMotivo(mot) -> muestra el formulario para agregar o editar un motivo
// de multa (si "mot" viene con datos, es edición).
function abrirFormMotivo(mot) {
  $("m-motivo-nuevo").value = mot ? mot.texto : "";
  $("m-motivo-nuevo-valor").value = mot ? mot.valor : "";
  $("btn-guardar-motivo").textContent = mot ? "💾 Guardar cambios" : "Guardar motivo";
  $("card-motivos-personalizados").classList.remove("oculto");
  $("form-motivo-nuevo").classList.remove("oculto");
  $("m-motivo-nuevo").focus();
}
$("btn-nuevo-motivo").addEventListener("click", () => abrirFormMotivo(null));
$("btn-cancelar-editar-motivo").addEventListener("click", limpiarFormMotivo);
$("btn-guardar-motivo").addEventListener("click", async () => {
  const texto = $("m-motivo-nuevo").value.trim();
  const valor = Number($("m-motivo-nuevo-valor").value);
  if (!texto) { alert("Escribe el motivo de la multa"); return; }
  if (!valor || valor <= 0) { alert("El valor del motivo debe ser mayor a 0"); return; }
  try {
    if (editandoMotivoId) {
      await api(`/api/motivos/${editandoMotivoId}/editar`, {
        method: "POST",
        body: { texto, valor },
      });
    } else {
      await api("/api/motivos", { method: "POST", body: { texto, valor } });
    }
    limpiarFormMotivo();
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

// Autocompletado de jugador en el formulario de multa (igual que «voy»).
let multaJugadorSugeridas = [];
let multaJugadorActivo = -1;
let temporizadorMultaJugador = null;

// buscarJugadorMulta() -> busca jugadores activos para el autocompletado del
// formulario de multa, ordenando los que empiezan con lo escrito primero.
function buscarJugadorMulta() {
  const q = normalizar($("m-jugador").value);
  const lista = estado.jugadores.filter((j) => j.activo);
  if (!q) {
    multaJugadorSugeridas = [];
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    multaJugadorSugeridas = empieza.concat(contiene).slice(0, 10);
  }
  multaJugadorActivo = -1;
  pintarSugerenciasJugadorMulta();
}

// pintarSugerenciasJugadorMulta() -> dibuja las sugerencias de jugador para la
// multa y resalta la seleccionada.
function pintarSugerenciasJugadorMulta() {
  const caja = $("m-jugador-sugerencias");
  if (!multaJugadorSugeridas.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = multaJugadorSugeridas.map((s, n) => `
    <div data-n="${n}" class="${n === multaJugadorActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}${s.deuda ? ` · debe ${pesos(s.deuda)}` : ""}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

// elegirJugadorMulta(s) -> al elegir un jugador en el autocompletado de multa,
// guarda su id y escribe su nombre en el campo.
function elegirJugadorMulta(s) {
  multaJugadorId = s.id;
  $("m-jugador").value = s.nombre;
  $("m-jugador-sugerencias").classList.add("oculto");
}

$("m-jugador").addEventListener("input", () => {
  multaJugadorId = null;
  clearTimeout(temporizadorMultaJugador);
  temporizadorMultaJugador = setTimeout(buscarJugadorMulta, 140);
});
$("m-jugador").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    multaJugadorActivo = Math.max(0, Math.min(multaJugadorSugeridas.length - 1,
      multaJugadorActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasJugadorMulta();
  } else if (e.key === "Enter") {
    if (multaJugadorActivo >= 0 && multaJugadorSugeridas[multaJugadorActivo]) {
      e.preventDefault();
      elegirJugadorMulta(multaJugadorSugeridas[multaJugadorActivo]);
    }
  } else if (e.key === "Escape") {
    $("m-jugador-sugerencias").classList.add("oculto");
  }
});
$("m-jugador-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirJugadorMulta(multaJugadorSugeridas[Number(div.dataset.n)]);
});
$("btn-cancelar-multa").addEventListener("click", () => {
  cerrarEditarMulta();
  $("card-registrar-multa").classList.add("oculto");
});
$("btn-nuevo-multa-top").addEventListener("click", () => {
  const card = $("card-registrar-multa");
  if (card.classList.contains("oculto")) {
    cerrarEditarMulta();
    $("card-registrar-multa").classList.remove("oculto");
    $("m-jugador").focus();
  } else {
    card.classList.add("oculto");
  }
});
$("btn-guardar-multa").addEventListener("click", async () => {
  const opMotivo = $("m-motivo-comun").selectedOptions[0];
  // El valor de la multa sale del motivo elegido (ya no hay campo propio).
  const valor = opMotivo && opMotivo.value ? opMotivo.value : (multaValorOriginal || 0);
  const cuerpo = {
    participante_id: multaJugadorId,
    fecha: $("m-fecha").value,
    valor,
    abono: $("m-abono").value,
    motivo: opMotivo && opMotivo.dataset.texto ? opMotivo.dataset.texto : "",
    plazo: $("m-plazo").value,
  };
  try {
    if (editandoMultaId) {
      await api(`/api/multas/${editandoMultaId}/editar`, {
        method: "POST",
        body: {
          participante_id: cuerpo.participante_id,
          fecha: cuerpo.fecha,
          valor: cuerpo.valor,
          abono: cuerpo.abono,
          motivo: cuerpo.motivo,
          plazo: cuerpo.plazo,
        },
      });
      cerrarEditarMulta();
    } else {
      await api("/api/multas", { method: "POST", body: cuerpo });
    }
    $("m-motivo-comun").value = "";
    $("m-abono").value = 0;
    $("m-plazo").value = "";
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

// ---------------------------------------------------------- donaciones
let editandoDonacionId = null;
let donacionJugadorSugeridas = [];
let donacionJugadorActivo = -1;
let temporizadorDonacionJugador = null;

function buscarJugadorDonacion() {
  const q = normalizar($("dn-nombre").value);
  const lista = estado.jugadores.filter((j) => j.activo);
  if (!q) {
    donacionJugadorSugeridas = [];
  } else {
    const empieza = lista.filter((j) => normalizar(j.nombre).startsWith(q));
    const contiene = lista.filter((j) =>
      normalizar(j.nombre).includes(q) && !empieza.includes(j));
    donacionJugadorSugeridas = empieza.concat(contiene).slice(0, 10);
  }
  donacionJugadorActivo = -1;
  pintarSugerenciasDonacion();
}

function pintarSugerenciasDonacion() {
  const caja = $("dn-nombre-sugerencias");
  if (!donacionJugadorSugeridas.length) { caja.classList.add("oculto"); return; }
  caja.innerHTML = donacionJugadorSugeridas.map((s, n) => `
    <div data-n="${n}" class="${n === donacionJugadorActivo ? "activa" : ""}">
      <span>${emoji(s.genero)} ${esc(s.nombre)}</span>
      <span class="meta">${s.miembro ? "grupo" : "invitad@"}</span>
    </div>`).join("");
  caja.classList.remove("oculto");
}

function elegirJugadorDonacion(s) {
  $("dn-nombre").value = s.nombre;
  $("dn-nombre-sugerencias").classList.add("oculto");
}

$("dn-nombre").addEventListener("input", () => {
  clearTimeout(temporizadorDonacionJugador);
  temporizadorDonacionJugador = setTimeout(buscarJugadorDonacion, 140);
});
$("dn-nombre").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    donacionJugadorActivo = Math.max(0, Math.min(donacionJugadorSugeridas.length - 1,
      donacionJugadorActivo + (e.key === "ArrowDown" ? 1 : -1)));
    pintarSugerenciasDonacion();
  } else if (e.key === "Enter") {
    if (donacionJugadorActivo >= 0 && donacionJugadorSugeridas[donacionJugadorActivo]) {
      e.preventDefault();
      elegirJugadorDonacion(donacionJugadorSugeridas[donacionJugadorActivo]);
    }
  } else if (e.key === "Escape") {
    $("dn-nombre-sugerencias").classList.add("oculto");
  }
});
$("dn-nombre-sugerencias").addEventListener("click", (e) => {
  const div = e.target.closest("div[data-n]");
  if (div) elegirJugadorDonacion(donacionJugadorSugeridas[Number(div.dataset.n)]);
});

function datosFormDonacion() {
  return {
    nombre: $("dn-nombre").value.trim(),
    fecha: $("dn-fecha").value,
    valor: Number($("dn-valor").value) || 0,
  };
}

function abrirEditarDonacion(don) {
  editandoDonacionId = don.id;
  $("dn-nombre").value = don.nombre || "";
  $("dn-fecha").value = don.fecha || "";
  $("dn-valor").value = don.valor || "";
  $("dn-nombre-sugerencias").classList.add("oculto");
  $("btn-guardar-donacion").textContent = "💾 Guardar cambios";
  $("card-registrar-donacion").classList.remove("oculto");
  window.scrollTo({ top: 0 });
}

function cerrarEditarDonacion() {
  editandoDonacionId = null;
  donacionJugadorSugeridas = [];
  donacionJugadorActivo = -1;
  $("dn-nombre").value = "";
  $("dn-fecha").value = new Date().toISOString().slice(0, 10);
  $("dn-valor").value = "";
  $("dn-nombre-sugerencias").classList.add("oculto");
  $("dn-nombre-sugerencias").innerHTML = "";
  $("btn-guardar-donacion").textContent = "Guardar";
}

$("btn-cancelar-donacion").addEventListener("click", () => {
  cerrarEditarDonacion();
  $("card-registrar-donacion").classList.add("oculto");
});

$("btn-nueva-donacion-top").addEventListener("click", () => {
  const card = $("card-registrar-donacion");
  if (card.classList.contains("oculto")) {
    cerrarEditarDonacion();
    card.classList.remove("oculto");
    $("dn-nombre").focus();
  } else {
    card.classList.add("oculto");
  }
});

$("btn-guardar-donacion").addEventListener("click", async () => {
  const cuerpo = datosFormDonacion();
  if (!cuerpo.nombre) { alert("Escribe el nombre de la persona"); return; }
  if (!cuerpo.fecha) { alert("Selecciona la fecha de la donación"); return; }
  if (cuerpo.valor <= 0) { alert("El valor de la donación debe ser mayor a 0"); return; }
  try {
    if (editandoDonacionId) {
      await api(`/api/donaciones/${editandoDonacionId}/editar`, { method: "POST", body: cuerpo });
    } else {
      await api("/api/donaciones", { method: "POST", body: cuerpo });
    }
    cerrarEditarDonacion();
    $("card-registrar-donacion").classList.add("oculto");
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

// ------------------------------------------------ limpiar multas por corte
// resumenCorte() -> cuenta las multas PAGADAS que caen en el rango de meses
// elegido. Devuelve null si el rango todavía no es válido.
function resumenCorte() {
  const desde = $("corte-desde").value;
  const hasta = $("corte-hasta").value;
  if (!desde || !hasta || desde > hasta) return null;
  const multas = (estado.multas || []).filter((m) => m.estado === "pagada"
    && m.fecha && m.fecha.slice(0, 7) >= desde && m.fecha.slice(0, 7) <= hasta);
  return {
    desde, hasta, cantidad: multas.length,
    total: multas.reduce((s, m) => s + (m.valor || 0), 0),
  };
}

function pintarResumenCorte() {
  const r = resumenCorte();
  const p = $("corte-resumen");
  if (!r) {
    p.textContent = $("corte-desde").value && $("corte-hasta").value
      ? "El mes inicial no puede ser posterior al mes final."
      : "Elige el mes inicial y el mes final del corte.";
    return;
  }
  const plural = r.cantidad === 1 ? "" : "s";
  p.textContent = r.cantidad
    ? `Se eliminarán ${r.cantidad} multa${plural} pagada${plural} por ${pesos(r.total)}.`
    : "No hay multas pagadas en ese rango.";
}

$("btn-limpiar-corte").addEventListener("click", () => {
  const card = $("card-limpiar-corte");
  if (card.classList.contains("oculto")) {
    pintarResumenCorte();
    card.classList.remove("oculto");
  } else {
    card.classList.add("oculto");
  }
});
$("corte-desde").addEventListener("input", pintarResumenCorte);
$("corte-hasta").addEventListener("input", pintarResumenCorte);
$("btn-cancelar-corte").addEventListener("click", () => {
  $("card-limpiar-corte").classList.add("oculto");
});
$("btn-borrar-corte").addEventListener("click", async () => {
  const r = resumenCorte();
  if (!r) {
    pintarResumenCorte();
    return;
  }
  if (!r.cantidad) {
    aviso("No hay multas pagadas en ese rango.");
    return;
  }
  if (!confirm(`Se eliminarán ${r.cantidad} multa(s) pagada(s) por ${pesos(r.total)}.\n\n`
    + "Esta acción no se puede deshacer. ¿Continuar?")) return;
  try {
    const res = await api("/api/multas/limpiar", {
      method: "POST", body: { desde: r.desde, hasta: r.hasta },
    });
    aviso(`Listo: se eliminaron ${res.eliminadas} multas pagadas (${pesos(res.total)}).`);
    await cargar();
    pintarResumenCorte();
  } catch (err) {
    alert(err.message);
  }
});

// -------------------------------------------------------------- jugadores
$("btn-nuevo-jugador-top").addEventListener("click", () => {
  const card = $("card-registrar-jugador");
  if (card.classList.contains("oculto")) {
    card.classList.remove("oculto");
    $("j-nombre").focus();
  } else {
    card.classList.add("oculto");
  }
});
$("btn-cancelar-jugador").addEventListener("click", () =>
  $("card-registrar-jugador").classList.add("oculto"));
$("btn-agregar-jugador").addEventListener("click", async () => {
  try {
    await api("/api/jugadores", {
      method: "POST",
      body: {
        nombre: $("j-nombre").value,
        genero: $("j-genero").value,
        miembro: 1,
      },
    });
    $("j-nombre").value = "";
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

// ----------------------------------------------------------------- config
$("btn-cambiar-cupos").addEventListener("click", () => {
  $("cupos-mujeres").value = estado.config.cupos_mujeres || 6;
  $("cupos-hombres").value = estado.config.cupos_hombres || 6;
  const cc = $("card-cupos");
  cc.classList.remove("oculto");
  cc.style.display = "";
});
$("btn-cancelar-cupos").addEventListener("click", () => {
  const cc = $("card-cupos");
  cc.classList.add("oculto");
  cc.style.display = "none";
});
$("btn-guardar-cupos").addEventListener("click", async () => {
  const mujeres = Number($("cupos-mujeres").value);
  const hombres = Number($("cupos-hombres").value);
  if (!Number.isInteger(mujeres) || !Number.isInteger(hombres) || mujeres < 0 || hombres < 0) {
    alert("Ingresa números válidos para los cupos.");
    return;
  }
  try {
    await api("/api/config", {
      method: "POST",
      body: {
        cupos_mujeres: String(mujeres),
        cupos_hombres: String(hombres),
        cupos_personalizados: "1",
      },
    });
    $("card-cupos").classList.add("oculto");
    $("card-cupos").style.display = "none";
    await cargar();
    alert("Cupos actualizados");
  } catch (err) {
    alert(err.message);
  }
});

// Registrar jugador desde la pestaña NÓMINA.
$("btn-registrar-jugador-nomina").addEventListener("click", () => {
  const card = $("card-registrar-jugador-nomina");
  card.classList.remove("oculto");
  card.style.display = "";
  $("j-genero-nomina").value = "";
  $("j-nombre-nomina").focus();
});
$("btn-cancelar-jugador-nomina").addEventListener("click", () => {
  const card = $("card-registrar-jugador-nomina");
  card.classList.add("oculto");
  card.style.display = "none";
});
$("btn-agregar-jugador-nomina").addEventListener("click", async () => {
  const nombre = $("j-nombre-nomina").value.trim();
  if (!nombre) { alert("Escribe el nombre del jugador"); return; }
  const genero = $("j-genero-nomina").value;
  if (!genero) { alert("Selecciona el género del jugador"); return; }
  try {
    await api("/api/jugadores", {
      method: "POST",
      body: { nombre, genero, miembro: 1 },
    });
    const card = $("card-registrar-jugador-nomina");
    card.classList.add("oculto");
    card.style.display = "none";
    $("j-nombre-nomina").value = "";
    $("j-genero-nomina").value = "";
    await cargar();
    aviso(`Jugador "${nombre}" registrado.`);
  } catch (err) {
    alert(err.message);
  }
});

document.querySelectorAll('[id^="cf-"]').forEach((el) => {
  el.addEventListener("focus", () => (editandoConfig = true));
});
$("btn-guardar-config").addEventListener("click", async () => {
  const cuerpo = {};
  document.querySelectorAll('[id^="cf-"]').forEach((el) => {
    const clave = el.id.slice(3);
    // el PIN vacío significa "dejarlo como está"; para quitarlo se escribe SIN-PIN
    if (clave === "pin") {
      if (!el.value.trim()) return;
      cuerpo.pin = el.value.trim().toUpperCase() === "SIN-PIN" ? "" : el.value.trim();
      return;
    }
    cuerpo[clave] = el.value;
  });
  try {
    await api("/api/config", { method: "POST", body: cuerpo });
    editandoConfig = false;
    await cargar();
    alert("Configuración guardada");
  } catch (err) {
    alert(err.message);
  }
});

// ---------------------------------------------- reglas y reglamento (Config)
$("btn-nueva-regla").addEventListener("click", () => {
  editandoReglaId = null;
  $("regla-texto").value = "";
  $("btn-guardar-regla").textContent = "Guardar regla";
  $("form-regla").classList.remove("oculto");
  $("regla-texto").focus();
});
$("btn-cancelar-regla").addEventListener("click", resetFormRegla);
$("btn-guardar-regla").addEventListener("click", async () => {
  const texto = $("regla-texto").value.trim();
  if (!texto) { alert("Escribe la regla"); return; }
  try {
    if (editandoReglaId) {
      await api(`/api/reglas/${editandoReglaId}/editar`, {
        method: "POST",
        body: { texto },
      });
    } else {
      await api("/api/reglas", { method: "POST", body: { texto } });
    }
    resetFormRegla();
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

$("btn-nueva-regla-multa").addEventListener("click", () => {
  editandoReglaMultaId = null;
  $("regla-multa-texto").value = "";
  $("regla-multa-motivo").value = "";
  $("btn-guardar-regla-multa").textContent = "Guardar regla";
  $("form-regla-multa").classList.remove("oculto");
  $("regla-multa-texto").focus();
});
$("btn-cancelar-regla-multa").addEventListener("click", resetFormReglaMulta);
$("btn-guardar-regla-multa").addEventListener("click", async () => {
  const texto = $("regla-multa-texto").value.trim();
  if (!texto) { alert("Escribe la regla de multa"); return; }
  const motivo_id = $("regla-multa-motivo").value || null;
  try {
    if (editandoReglaMultaId) {
      await api(`/api/reglamento/${editandoReglaMultaId}/editar`, {
        method: "POST",
        body: { texto, motivo_id },
      });
    } else {
      await api("/api/reglamento", { method: "POST", body: { texto, motivo_id } });
    }
    resetFormReglaMulta();
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

$("btn-nuevo-motivo-config").addEventListener("click", () => {
  editandoMotivoConfigId = null;
  $("mc-motivo-texto").value = "";
  $("mc-motivo-valor").value = "";
  $("btn-guardar-motivo-config").textContent = "Guardar motivo";
  $("form-motivo-config").classList.remove("oculto");
  $("mc-motivo-texto").focus();
});
$("btn-cancelar-motivo-config").addEventListener("click", resetFormMotivoConfig);
$("btn-guardar-motivo-config").addEventListener("click", async () => {
  const texto = $("mc-motivo-texto").value.trim();
  const valor = Number($("mc-motivo-valor").value);
  if (!texto) { alert("Escribe el motivo de la multa"); return; }
  if (!valor || valor <= 0) { alert("El valor del motivo debe ser mayor a 0"); return; }
  try {
    if (editandoMotivoConfigId) {
      await api(`/api/motivos/${editandoMotivoConfigId}/editar`, {
        method: "POST",
        body: { texto, valor },
      });
    } else {
      await api("/api/motivos", { method: "POST", body: { texto, valor } });
    }
    resetFormMotivoConfig();
    await cargar();
  } catch (err) {
    alert(err.message);
  }
});

$("btn-backup").addEventListener("click", async () => {
  if (!confirm("¿Crear una copia de seguridad de la base de datos?")) return;
  try {
    const r = await api("/api/config/backup", { method: "POST" });
    aviso(`Backup creado: ${r.archivo} (${r.en_descargas ? "en la carpeta backups/ y en Descargas" : "en la carpeta backups/"}).`);
  } catch (err) {
    aviso(err.message, true);
  }
});

$("btn-importar-backup").addEventListener("click", () => {
  $("input-importar-backup").click();
});

$("input-importar-backup").addEventListener("change", async () => {
  const input = $("input-importar-backup");
  const archivo = input.files && input.files[0];
  input.value = "";
  if (!archivo) return;
  if (archivo.size > 10 * 1024 * 1024) {
    aviso("El archivo es demasiado grande (máximo 10 MB).", true);
    return;
  }
  if (!confirm(`¿Importar el backup "${archivo.name}"?\n\nSe reemplazarán TODOS los datos actuales. Antes se guarda un backup automático de seguridad.`)) return;
  try {
    const contenido = await leerArchivoBase64(archivo);
    const r = await api("/api/config/importar", { method: "POST", body: { nombre: archivo.name, contenido } });
    alert(`Backup importado: ${r.archivo}\n\nLa página se recargará con los datos importados.`);
    location.reload();
  } catch (err) {
    aviso(err.message, true);
  }
});

function leerArchivoBase64(archivo) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onload = () => resolve(String(lector.result || "").split(",", 2)[1] || "");
    lector.onerror = () => reject(new Error("No se pudo leer el archivo"));
    lector.readAsDataURL(archivo);
  });
}

// ------------------------------------------------------- whatsapp y login
// "estado.texto" es el mensaje listo para pegar en WhatsApp que arma el servidor.
//
// Copiar al portapapeles en el navegador tiene DOS caminos:
//   1. API moderna: navigator.clipboard.writeText(). Solo funciona si la página
//      está en un contexto seguro (HTTPS o localhost). En el computador por lo
//      general sí está disponible; en el CELULAR (si entras por la IP de tu red)
//      NO existe, por eso hay que usar el método de respaldo.
//   2. Respaldo universal: crear un <textarea> temporal invisible, seleccionar su
//      texto y llamar document.execCommand("copy"), que sí funciona en móviles.
//
// copiarAlPortapapeles(texto)  -> elige el método disponible y devuelve una
//                                 Promise que resuelve true/false si copió.
function copiarAlPortapapeles(texto) {
  return new Promise((resolver, rechazar) => {
    // window.isSecureContext = true solo si la página está servida con HTTPS
    // o es localhost. Ahí la API moderna está permitida.
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(texto).then(
        () => resolver(true),           // copió con la API moderna
        () => resolver(copiarConTextArea(texto)) // si falla, usa el respaldo
      );
    } else {
      // Celular (o cualquier navegador sin contexto seguro): respaldo directo.
      resolver(copiarConTextArea(texto));
    }
  });
}

// copiarConTextArea(texto) -> método de respaldo. Crea un textarea invisible,
// selecciona el texto y ejecuta la orden nativa de copiado. Devuelve true/false.
function copiarConTextArea(texto) {
  const temporal = document.createElement("textarea");
  temporal.value = texto;
  temporal.setAttribute("readonly", ""); // evita que el teclado se abra en el móvil
  // Lo ponemos fuera de la pantalla para que no se vea ni mueva el scroll.
  temporal.style.position = "fixed";
  temporal.style.top = "-9999px";
  document.body.appendChild(temporal);
  // Selecciona TODO el contenido del textarea.
  temporal.select();
  temporal.setSelectionRange(0, temporal.value.length);
  // Ejecuta la orden de copiado del navegador (funciona en móviles).
  const copiado = document.execCommand("copy");
  // Limpia el elemento temporal para no dejar basura en la página.
  document.body.removeChild(temporal);
  return copiado;
}

// copiarTextoWhatsapp(boton) -> copia el texto de WhatsApp y avisa en el
// propio botón ("¡Copiado!") sin importar cuál de los dos botones se pulsó.
async function copiarTextoWhatsapp(boton) {
  try {
    // estado.texto es el mensaje que el servidor generó para WhatsApp.
    const copiado = await copiarAlPortapapeles(estado.texto);
    // Si no se pudo copiar, avisamos para que lo haga a mano.
    boton.textContent = copiado ? "¡Copiado!" : "Copia manual";
  } catch {
    boton.textContent = "Copia manual";
  }
  // Vuelve a decir "Copiar" después de 2 segundos.
  setTimeout(() => (boton.textContent = "Copiar"), 2000);
}

// Botón "Copiar" de la tarjeta de WhatsApp.
$("btn-copiar").addEventListener("click", () => copiarTextoWhatsapp($("btn-copiar")));
// Botón "Copiar" que está al lado de "Anotar en nómina".
$("btn-copiar-anotar").addEventListener("click", () =>
  copiarTextoWhatsapp($("btn-copiar-anotar")));

// ------------------------------------------------------- imagen de nómina
// generarImagenNomina() -> dibuja una imagen con la información de la nómina
// y la copia al portapapeles (o la descarga como respaldo).
async function generarImagenNomina() {
  const boton = $("btn-imagen");
  boton.textContent = "Generando...";
  boton.disabled = true;
  try {
    const c = estado.config;
    const p = estado.partido;
    if (!p) {
      alert("No hay partido activo para generar la imagen.");
      return;
    }
    const { mujeres: cuposF, hombres: cuposM, usadas_f: uf, usadas_m: um } = estado.cupos;
    const total = cuposF + cuposM;
    const nominaF = estado.nomina.filter((i) => i.genero === "F");
    const nominaM = estado.nomina.filter((i) => i.genero === "M");
    const esperaF = estado.espera.filter((i) => i.genero === "F");
    const esperaM = estado.espera.filter((i) => i.genero === "M");

    // --- CONFIGURACIÓN DEL CANVAS ---
    const W = 1080;
    const PAD = 60;
    const FONDO = "#ffffff";
    const MORADO = "#3b0f7a";
    const MORADO_CLARO = "#5b21b6";
    const ROSE = "#fdf2f8";
    const ROSE_BORDER = "#fbcfe8";
    const BLUE = "#eff6ff";
    const BLUE_BORDER = "#bfdbfe";
    const TEXTO = "#1f2937";
    const SUAVE = "#6b7280";
    const VERDE = "#16a34a";

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    // Primera pasada: calcular altura total
    let H = 0;
    const LH = 36; // línea de altura
    const SEC_PADDING = 30;

    H += 50; // grupo nombre
    H += 10; // espacio
    H += LH; // fecha
    H += LH; // hora
    H += LH; // cancha
    H += 30; // espacio antes de nómina
    // nómina mujeres
    H += SEC_PADDING; // padding superior
    H += 44; // título sección
    H += cuposF * LH; // líneas
    H += SEC_PADDING; // padding inferior
    H += 20; // espacio
    // nómina hombres
    H += SEC_PADDING;
    H += 44;
    H += cuposM * LH;
    H += SEC_PADDING;
    H += 20;
    // lista de espera
    H += SEC_PADDING;
    H += 44; // título "LISTA DE ESPERA"
    H += LH; // sub-título "Mujeres:"
    H += (esperaF.length || 1) * LH; // mujeres espera (mínimo 1 línea)
    H += 10; // espacio entre secciones
    H += LH; // sub-título "Hombres:"
    H += (esperaM.length || 1) * LH; // hombres espera
    H += SEC_PADDING;
    H += 40; // margen inferior

    canvas.width = W;
    canvas.height = H;

    // --- FONDO ---
    ctx.fillStyle = FONDO;
    ctx.fillRect(0, 0, W, H);

    let y = 0;

    // --- ENCABEZADO: nombre del grupo ---
    ctx.fillStyle = MORADO;
    ctx.font = "bold 38px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(c.nombre_grupo, W / 2, y + 42);
    y += 55;

    ctx.textAlign = "left";
    ctx.font = "bold 30px sans-serif";
    ctx.fillStyle = MORADO;

    const infoItems = [
      { label: "📅 Fecha:", value: p.fecha_es },
      { label: "🕕 Hora:", value: p.hora_es },
      { label: "🏟 Cancha:", value: p.cancha },
    ];
    for (const item of infoItems) {
      ctx.font = "bold 30px sans-serif";
      ctx.fillStyle = MORADO;
      ctx.fillText(item.label, PAD, y + 28);
      ctx.font = "30px sans-serif";
      ctx.fillStyle = TEXTO;
      ctx.fillText(" " + item.value, PAD + ctx.measureText(item.label).width, y + 28);
      y += LH;
    }
    y += 20;

    // --- FUNCIÓN AUXILIAR: dibujar sección de género ---
    function dibujarSeccion(titulo, emoji, lista, cupos, colorFondo, colorBorde, numeroInicio) {
      // Fondo de sección
      ctx.fillStyle = colorFondo;
      roundRect(ctx, PAD - 20, y, W - (PAD - 20) * 2, SEC_PADDING * 2 + 44 + cupos * LH, 16);
      ctx.fill();
      ctx.strokeStyle = colorBorde;
      ctx.lineWidth = 2;
      roundRect(ctx, PAD - 20, y, W - (PAD - 20) * 2, SEC_PADDING * 2 + 44 + cupos * LH, 16);
      ctx.stroke();

      y += SEC_PADDING;

      // Título
      ctx.font = "bold 32px sans-serif";
      ctx.fillStyle = MORADO;
      ctx.textAlign = "left";
      ctx.fillText(`${emoji} ${titulo}`, PAD, y + 32);
      ctx.font = "28px sans-serif";
      ctx.fillStyle = SUAVE;
      const used = lista.length;
      ctx.fillText(`  ${used}/${cupos}`, PAD + ctx.measureText(`${emoji} ${titulo}`).width + 10, y + 32);
      y += 44;

      // Líneas numeradas
      ctx.font = "28px sans-serif";
      for (let n = 0; n < cupos; n++) {
        const num = numeroInicio + n;
        const jugador = n < lista.length ? lista[n] : null;
        ctx.fillStyle = SUAVE;
        ctx.fillText(`${num + 1}:`, PAD + 20, y + 26);
        if (jugador) {
          const emojiJ = jugador.genero === "F" ? (c.emoji_f || "🌹") : (c.emoji_m || "⚽");
          const extra = jugador.invitado_por ? ` (${jugador.invitado_por})` : "";
          ctx.fillStyle = TEXTO;
          ctx.fillText(`${emojiJ} ${jugador.nombre}${extra}`, PAD + 60, y + 26);
        }
        y += LH;
      }

      y += SEC_PADDING;
    }

    // --- NÓMINA FEMENINO ---
    dibujarSeccion("FEMENINO", "🌹", nominaF, cuposF, ROSE, ROSE_BORDER, 0);

    y += 20;

    // --- NÓMINA MASCULINO ---
    dibujarSeccion("MASCULINO", "⚽", nominaM, cuposM, BLUE, BLUE_BORDER, cuposF);

    y += 20;

    // --- LISTA DE ESPERA ---
    ctx.fillStyle = "#f9fafb";
    const esperaAltura = SEC_PADDING * 2 + 44 + LH + Math.max(esperaF.length, 1) * LH + 10 + LH + Math.max(esperaM.length, 1) * LH;
    roundRect(ctx, PAD - 20, y, W - (PAD - 20) * 2, esperaAltura, 16);
    ctx.fill();
    ctx.strokeStyle = "#e5e7eb";
    ctx.lineWidth = 2;
    roundRect(ctx, PAD - 20, y, W - (PAD - 20) * 2, esperaAltura, 16);
    ctx.stroke();

    y += SEC_PADDING;

    ctx.font = "bold 32px sans-serif";
    ctx.fillStyle = MORADO;
    ctx.fillText("📋 LISTA DE ESPERA", PAD, y + 32);
    y += 44;

    // Espera femenino
    ctx.font = "bold 26px sans-serif";
    ctx.fillStyle = MORADO;
    ctx.fillText(`🌹 Femenino:`, PAD + 20, y + 24);
    y += LH;
    ctx.font = "26px sans-serif";
    if (esperaF.length) {
      for (const i of esperaF) {
        ctx.fillStyle = TEXTO;
        ctx.fillText(`• ${i.nombre}`, PAD + 40, y + 24);
        y += LH;
      }
    } else {
      ctx.fillStyle = SUAVE;
      ctx.fillText("(ninguna)", PAD + 40, y + 24);
      y += LH;
    }
    y += 10;

    // Espera masculino
    ctx.font = "bold 26px sans-serif";
    ctx.fillStyle = MORADO;
    ctx.fillText(`⚽ Masculino:`, PAD + 20, y + 24);
    y += LH;
    ctx.font = "26px sans-serif";
    if (esperaM.length) {
      for (const i of esperaM) {
        ctx.fillStyle = TEXTO;
        ctx.fillText(`• ${i.nombre}`, PAD + 40, y + 24);
        y += LH;
      }
    } else {
      ctx.fillStyle = SUAVE;
      ctx.fillText("(ninguno)", PAD + 40, y + 24);
      y += LH;
    }

    // --- COMPARTIR O DESCARGAR ---
    const blob = await new Promise((res) => canvas.toBlob(res, "image/png"));
    const archivo = new File([blob], "nomina.png", { type: "image/png" });

    // Móvil: usar Web Share API para enviar directo a WhatsApp u otra app.
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [archivo] })) {
      await navigator.share({ files: [archivo] });
      boton.textContent = "¡Compartida!";
    } else if (navigator.clipboard && window.isSecureContext && navigator.clipboard.write) {
      // Escritorio: copiar imagen al portapapeles.
      try {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        boton.textContent = "¡Imagen copiada!";
      } catch {
        // Último recurso: descargar
        descargarBlob(blob);
        boton.textContent = "Descargada";
      }
    } else {
      // Si no hay nada disponible: descargar
      descargarBlob(blob);
      boton.textContent = "Descargada";
    }
    setTimeout(() => { boton.textContent = "Imagen"; boton.disabled = false; }, 2500);
  } catch (e) {
    console.error("Error al generar imagen:", e);
    boton.textContent = "Error";
    setTimeout(() => { boton.textContent = "Imagen"; boton.disabled = false; }, 2500);
  }
}

// roundRect(ctx, x, y, w, h, r) -> dibuja un rectángulo con esquinas redondeadas.
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// descargarBlob(blob) -> descarga un blob como archivo.
function descargarBlob(blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "nomina.png";
  a.click();
  URL.revokeObjectURL(url);
}

$("btn-imagen").addEventListener("click", () => generarImagenNomina());

$("btn-login").addEventListener("click", () => {
  $("login-error").classList.add("oculto");
  $("login-pin").value = "";
  $("modal-login").classList.remove("oculto");
  $("login-pin").focus();
});
$("btn-cerrar-login").addEventListener("click", () => $("modal-login").classList.add("oculto"));
$("login-pin").addEventListener("keydown", (e) => e.key === "Enter" && entrar());
$("btn-entrar").addEventListener("click", entrar);

async function entrar() {
  try {
    await api("/api/login", { method: "POST", body: { pin: $("login-pin").value } });
    $("modal-login").classList.add("oculto");
    await cargar();
  } catch (err) {
    $("login-error").textContent = err.message;
    $("login-error").classList.remove("oculto");
  }
}

$("btn-logout").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST" });
  await cargar();
});

$("m-fecha").value = new Date().toISOString().slice(0, 10);

// Al cargar (o volver a la pestaña con el estado restaurado del navegador),
// el destino siempre queda en "Automático (reglas)" y sin mensajes viejos.
window.addEventListener("pageshow", () => {
  $("a-destino").value = "";
  $("aviso").textContent = "";
  $("aviso").classList.add("oculto");
});

function aplicarPestanaGuardada() {
  const guardada = localStorage.getItem("pestana");
  const valida = guardada && document.querySelector(`.tabs button[data-tab="${guardada}"]`);
  if (guardada === "config" && estado.rol !== "directiva") {
    activarTab("partidos");
  } else if (valida) {
    activarTab(guardada);
  } else {
    activarTab("partidos");
  }
}

cargar().then(() => {
  const vista = localStorage.getItem(CLAVE_VISTA);
  if (vista && /^\d+$/.test(vista)) {
    partidoEnVista = vista;
    cargar(vista).then(() => {
      // Si ese partido ya no está (lo borraron o cancelaron), volver al
      // partido en uso y olvidar la vista guardada.
      if (String(estado.partido_vista_id) !== String(vista)) {
        partidoEnVista = null;
        localStorage.removeItem(CLAVE_VISTA);
        cargar().then(aplicarPestanaGuardada);
        return;
      }
      aplicarPestanaGuardada();
    });
  } else {
    aplicarPestanaGuardada();
  }
});
