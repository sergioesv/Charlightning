// La calculadora: la versión web de ventanas/principal_norma.py, editor_caso.py,
// resultados.py y desglose.py. Arma el caso con los formularios, lo manda al motor
// (en el servidor) y muestra lo que vuelve. Aquí no se calcula ningún riesgo.

import {CampoTexto, DatoFaltante, fotoDe, juntar, ponerFotoEn} from "./campos.js";
import {registrar} from "./eventos.js";
import {FormularioEstructura, FormularioLinea, FormularioZona, LISTA_DE_LINEAS, ListaDeFormularios,
        PanelEmplazamiento, configurar, conocerLineas, pestanas} from "./formularios.js";

const $ = (id) => document.getElementById(id);

const TITULOS = {1: "R1 · Pérdida de vidas humanas", 2: "R2 · Pérdida de servicio público",
                 3: "R3 · Pérdida de patrimonio cultural", 4: "R4 · Pérdida económica"};

// 2.506e-05 -> «2,506e-05», como el panel del programa.
function numero(valor) {
  if (valor === 0) return "0";
  const [mantisa, exponente] = valor.toExponential(3).split("e");
  const signo = exponente.startsWith("-") ? "-" : "+";
  return `${mantisa.replace(".", ",")}e${signo}${exponente.replace(/^[-+]/, "").padStart(2, "0")}`;
}

function porcentaje(parte, total) {
  return total ? `${((parte / total) * 100).toFixed(1).replace(".", ",")} %` : "—";
}

function escapar(texto) {
  const div = document.createElement("div");
  div.textContent = texto;
  return div.innerHTML;
}

function decir(texto, esError = false) {
  const estado = $("estado");
  estado.textContent = texto;
  estado.className = esError ? "error multilinea" : "pequeno";
}

async function pedir(url, opciones = {}) {
  const respuesta = await fetch(url, opciones);
  if (!respuesta.ok) {
    let detalle = `Error ${respuesta.status}`;
    try {
      const cuerpo = await respuesta.json();
      detalle = typeof cuerpo.detail === "string" ? cuerpo.detail : JSON.stringify(cuerpo.detail);
    } catch { /* el cuerpo no era JSON */ }
    throw new DatoFaltante(detalle);
  }
  return respuesta;
}

// --- Lo que se guarda en el navegador ----------------------------------------------
// Solo comodidades de quien está usando la página: las tablas de la norma (para abrir
// al instante la segunda vez) y el borrador del caso (para no perderlo al cambiar de
// página o recargar). Si el navegador no deja guardar, la página funciona igual.

const CLAVE_ESQUEMA = "charlightning:esquema";
const CLAVE_BORRADOR = "charlightning:borrador";

const almacen = {
  leer(clave) {
    try {
      const texto = localStorage.getItem(clave);
      return texto ? JSON.parse(texto) : null;
    } catch {
      return null;
    }
  },
  guardar(clave, valor) {
    try {
      localStorage.setItem(clave, JSON.stringify(valor));
    } catch { /* sin espacio o sin permiso: no pasa nada */ }
  },
  borrar(clave) {
    try {
      localStorage.removeItem(clave);
    } catch { /* igual */ }
  },
};

// Una huella corta del esquema: si las tablas cambian, el borrador viejo no se usa,
// porque sus listas apuntarían a otras filas.
function huella(texto) {
  let h = 0;
  for (let i = 0; i < texto.length; i++) h = (Math.imul(31, h) + texto.charCodeAt(i)) | 0;
  return `${texto.length}-${(h >>> 0).toString(36)}`;
}

// La ventanita «cargando»: avisa que algo está pasando mientras el servidor trabaja, y cuenta
// los segundos para que se vea que no se quedó pegado.
const espera = {
  inicio: 0,
  reloj: null,
  agradeciendo: false,
  mostrar(texto) {
    this.agradeciendo = false;
    $("espera").classList.remove("listo");
    $("espera-gracias").hidden = true;
    $("espera-nequi").hidden = true;
    $("espera-apoyar").setAttribute("aria-expanded", "false");
    $("espera-texto").textContent = texto;
    $("espera-tiempo").textContent = "";
    $("espera").hidden = false;
    document.body.setAttribute("aria-busy", "true");
    this.inicio = Date.now();
    clearInterval(this.reloj);
    this.reloj = setInterval(() => {
      const s = Math.floor((Date.now() - this.inicio) / 1000);
      $("espera-tiempo").textContent = s >= 3 ? `Van ${s} s…` : "";
    }, 500);
  },
  // El informe ya está: la misma ventana pasa a dar las gracias y a ofrecer apoyar el proyecto.
  agradecer() {
    clearInterval(this.reloj);
    this.agradeciendo = true;
    $("espera-texto").textContent = "Informe generado.";
    $("espera").classList.add("listo");
    $("espera-gracias").hidden = false;
    $("espera-cerrar").focus();
  },
  cerrar() {
    this.agradeciendo = false;
    this.ocultar();
  },
  ocultar() {
    if (this.agradeciendo) return;
    clearInterval(this.reloj);
    $("espera").classList.remove("listo");
    $("espera-gracias").hidden = true;
    $("espera").hidden = true;
    document.body.removeAttribute("aria-busy");
  },
};

const postJson = (url, datos) => pedir(url, {
  method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(datos),
});

// --- Datos del proyecto (la primera ventana del programa) -------------------------

class DatosProyecto {
  constructor(contenedor, resumen) {
    this.resumen = resumen;
    this.campos = {
      Proyecto: new CampoTexto(contenedor, "Proyecto:", {obligatorio: false, ancho: 40}),
      "Diseñador": new CampoTexto(contenedor, "Diseñador:", {obligatorio: false}),
      "Matrícula profesional": new CampoTexto(contenedor, "Matrícula profesional:", {obligatorio: false}),
      "Dirección": new CampoTexto(contenedor, "Dirección:", {obligatorio: false}),
      "Teléfono": new CampoTexto(contenedor, "Teléfono:", {obligatorio: false}),
    };
    const fila = document.createElement("div");
    fila.className = "campo";
    fila.innerHTML = '<label for="descripcion">Descripción:</label><span class="control">' +
      '<textarea id="descripcion" rows="4" cols="40"></textarea></span>';
    contenedor.append(fila);
    this.descripcion = fila.querySelector("textarea");
    contenedor.addEventListener("input", () => this.resumir());
    this.resumir();
  }

  // Cerrado, el recuadro dice qué tiene: así no se olvida que existe.
  resumir() {
    const d = this.leer();
    const algo = [d.Proyecto, d["Diseñador"]].filter(Boolean).join(" · ");
    this.resumen.textContent = algo ? `Datos del proyecto: ${algo}`
                                    : "Datos del proyecto (para el informe) — sin llenar";
    this.resumen.classList.toggle("sin-llenar", !algo);
  }

  // Los datos que vienen en un caso guardado («proyecto»: {Proyecto, Diseñador, …}).
  ponerDatos(datos = {}) {
    for (const [nombre, campo] of Object.entries(this.campos)) campo.poner(datos[nombre] ?? "");
    this.descripcion.value = datos["Descripción"] ?? "";
    this.resumir();
  }

  leer() {
    const datos = {};
    for (const [nombre, campo] of Object.entries(this.campos)) datos[nombre] = campo.crudo();
    datos["Descripción"] = this.descripcion.value.trim();
    return datos;
  }

  foto() {
    return {...fotoDe(this.campos), descripcion: this.descripcion.value};
  }

  ponerFoto(foto = {}) {
    ponerFotoEn(this.campos, foto);
    this.descripcion.value = foto.descripcion ?? "";
    this.resumir();
  }
}

// --- El editor del caso: N_G, estructura, zonas y líneas -----------------------------

class EditorCaso {
  constructor(contenedor) {
    this.contenedor = contenedor;
    this.construir();
  }

  construir() {
    this.contenedor.replaceChildren();
    this.emplazamiento = new PanelEmplazamiento(this.contenedor);
    // Las tres pestañas grandes son los pasos del caso: van numeradas y con cuántas hay.
    const p = pestanas(this.contenedor, ["Estructura", "Zonas", "Líneas"], {clase: "principales"});
    this.elegirPestana = p.elegir;
    const rotular = (boton, numero, nombre, cuantas) => {
      boton.innerHTML = `<span class="paso">${numero}</span> ${nombre}` +
        (cuantas === undefined ? "" : ` <span class="cuantas">(${cuantas})</span>`);
    };
    rotular(p.botones[0], 1, "Estructura");
    this.estructura = new FormularioEstructura(p.paneles[0]);
    // Sin zonas no hay riesgo que calcular: el mínimo es 1. Las líneas pueden ser cero.
    this.zonas = new ListaDeFormularios(p.paneles[1], (c) => new FormularioZona(c),
                                        {titulo: "Zonas de la estructura", singular: "zona", minimo: 1});
    this.lineas = new ListaDeFormularios(p.paneles[2], (c) => new FormularioLinea(c),
                                         {titulo: "Líneas que entran a la estructura", singular: "línea"});
    this.zonas.alCambiarCuantos = (n) => rotular(p.botones[1], 2, "Zonas", n);
    this.lineas.alCambiarCuantos = (n) => {
      rotular(p.botones[2], 3, "Líneas", n);
      this.sugerirLineas();
    };
    // Los sistemas internos revisan contra estas líneas el nombre de la que los alimenta.
    conocerLineas(() => this.lineas.formularios.map((f) => f.nombre()).filter(Boolean));
    this.zonas.alCambiarCuantos(0);
    this.lineas.alCambiarCuantos(0);
  }

  // Las sugerencias de «Lo alimenta la línea»: los nombres de las líneas que hay.
  sugerirLineas() {
    let lista = document.getElementById(LISTA_DE_LINEAS);
    if (!lista) {
      lista = document.createElement("datalist");
      lista.id = LISTA_DE_LINEAS;
      document.body.append(lista);
    }
    const nombres = [...new Set(this.lineas.formularios.map((f) => f.nombre()).filter(Boolean))];
    lista.replaceChildren(...nombres.map((n) => new Option(n)));
  }

  // El caso en el formato de casos/*.json, con las pérdidas de cada riesgo pedido.
  async caso(tipos) {
    await this.emplazamiento.preparar();
    const partes = juntar({
      ng: ["N_G", () => this.emplazamiento.resolver()],
      estructura: ["Estructura", () => this.estructura.leer()],
      lineas: ["Líneas", () => this.lineas.leer()],
      zonas: ["Zonas", () => this.zonas.leer(tipos)],
    });
    return {
      N_G: partes.ng.N_G,
      emplazamiento: partes.ng.emplazamiento,
      tipos,
      estructura: partes.estructura,
      lineas: partes.lineas,
      zonas: partes.zonas.map(({comun, perdidas}) => ({
        ...comun,
        perdidas: Object.fromEntries(tipos.map((t) => [String(t), perdidas[t]])),
      })),
      // Qué fila de cada tabla se eligió: el motor no lo necesita (usa los valores), pero
      // al abrir el caso se ve la fila elegida y no otra que tenga el mismo valor.
      filas: {
        estructura: this.estructura.filas(),
        lineas: this.lineas.filas(),
        zonas: this.zonas.filas(tipos),
      },
    };
  }

  // Abre lo que devuelve /api/abrir: {por_tipo: {tipo: caso}, N_G_guardado}.
  poner({por_tipo: casos, N_G_guardado, filas}) {
    this.construir();
    pegarFilas(casos, filas);
    const tipos = Object.keys(casos).sort();
    const alguno = casos[tipos[0]];
    const problemas = [];
    const intentar = (encabezado, f) => {
      try {
        f();
      } catch (error) {
        if (!(error instanceof DatoFaltante)) throw error;
        problemas.push(`${encabezado}:\n${error.message}`);
      }
    };
    this.emplazamiento.poner(alguno.N_G, alguno.emplazamiento, N_G_guardado);
    intentar("Estructura", () => this.estructura.poner(alguno.estructura));
    intentar("Líneas", () => this.lineas.poner(alguno.lineas));
    intentar("Zonas", () => this.zonas.poner(alguno.zonas.map(
      (_, i) => Object.fromEntries(tipos.map((t) => [t, casos[t].zonas[i]])))));
    if (problemas.length) throw new DatoFaltante(problemas.join("\n\n"));
  }

  foto() {
    return {
      emplazamiento: this.emplazamiento.foto(),
      estructura: this.estructura.foto(),
      zonas: this.zonas.foto(),
      lineas: this.lineas.foto(),
    };
  }

  ponerFoto(foto) {
    this.construir();
    this.emplazamiento.ponerFoto(foto.emplazamiento || {});
    this.estructura.ponerFoto(foto.estructura);
    this.zonas.ponerFoto(foto.zonas);
    this.lineas.ponerFoto(foto.lineas);
  }
}

// Pega a cada objeto del caso las filas que se habían elegido (si el archivo las trae).
function pegarFilas(casos, filas) {
  if (!filas || typeof filas !== "object") return;
  for (const [tipo, caso] of Object.entries(casos)) {
    if (filas.estructura) caso.estructura._filas = filas.estructura;
    (caso.lineas || []).forEach((linea, i) => { linea._filas = filas.lineas?.[i]; });
    (caso.zonas || []).forEach((zona, i) => {
      const f = filas.zonas?.[i];
      if (!f) return;
      zona._filas = {...(f.comun || {}), ...(f.perdidas?.[tipo] || {})};
      (zona.sistemas_internos || []).forEach((s, j) => { s._filas = f.sistemas?.[j]; });
    });
  }
}

// --- Resultados ------------------------------------------------------------------------

class PanelResultados {
  constructor() {
    this.cuerpo = $("filas-resultados");
    this.resumen = $("resumen");
    this.notas = $("notas");
    this.boton = $("b-desglose");
    this.elegido = null;
    this.obsoleto = false;
    this.resultados = null;
  }

  limpiar() {
    $("cta-servicio").hidden = true;
    this.cuerpo.innerHTML = '<tr><td colspan="4" class="pequeno">Pulse «Calcular».</td></tr>';
    this.resumen.textContent = "";
    this.resumen.className = "";
    this.notas.replaceChildren();
    this.boton.disabled = true;
    this.elegido = null;
    this.resultados = null;
    this.marcarObsoleto(false);
  }

  mostrar(datos) {
    this.marcarObsoleto(false);
    this.resultados = datos.riesgos;
    const filas = [];
    for (const [tipo, r] of Object.entries(datos.riesgos)) {
      const clase = r.cumple ? "cumple" : "no-cumple";
      filas.push(`<tr class="riesgo ${clase}" data-tipo="${tipo}" tabindex="0">
        <td><b>${TITULOS[tipo]}</b></td><td class="num">${numero(r.total)}</td>
        <td class="num">${numero(r.R_T)}</td><td class="num">${r.cumple ? "Cumple" : "No cumple"}</td></tr>`);
      for (const [nombre, z] of Object.entries(r.zonas)) {
        filas.push(`<tr class="zona" data-tipo="${tipo}"><td class="sangria">${escapar(nombre)}</td>
          <td class="num">${numero(z.total)}</td><td></td><td class="num">${porcentaje(z.total, r.total)}</td></tr>`);
      }
    }
    this.cuerpo.innerHTML = filas.join("");
    this.cuerpo.querySelectorAll("tr").forEach((fila) => {
      fila.addEventListener("click", () => this.elegir(fila.dataset.tipo));
    });
    const incumplen = Object.entries(datos.riesgos).filter(([, r]) => !r.cumple).map(([t]) => `R${t}`);
    this.resumen.textContent = incumplen.length
      ? `No cumple: ${incumplen.join(", ")}. Hace falta protección.`
      : "Los riesgos evaluados están por debajo del tolerable.";
    this.resumen.className = incumplen.length ? "no-cumple" : "cumple";
    $("cta-servicio").hidden = !incumplen.length;
    this.notas.replaceChildren(...datos.avisos.map((a) => {
      const p = document.createElement("p");
      p.className = "aviso";
      p.textContent = `Ojo: ${a}`;
      return p;
    }));
    this.boton.disabled = false;
    this.elegido = null;
  }

  elegir(tipo) {
    if (this.obsoleto) return;
    this.elegido = tipo;
    this.cuerpo.querySelectorAll("tr").forEach((f) => f.classList.toggle("elegida", f.dataset.tipo === tipo));
  }

  // Si no hay ninguno elegido, el primero que no cumple.
  riesgoParaDesglose() {
    if (this.elegido) return Number(this.elegido);
    const entradas = Object.entries(this.resultados || {});
    const incumple = entradas.find(([, r]) => !r.cumple);
    return Number((incumple || entradas[0])[0]);
  }

  // Los datos cambiaron: lo que se ve ya no sale de lo escrito.
  marcarObsoleto(si = true) {
    if (si && !this.resultados) return;
    this.obsoleto = si;
    $("panel-resultados").classList.toggle("obsoleto", si);
    if (si) {
      this.resumen.textContent = "Los datos cambiaron: hay que volver a calcular.";
      this.resumen.className = "";
      this.boton.disabled = true;
      $("panel-desglose").hidden = true;
    }
  }
}

// --- ¿De dónde viene el riesgo? ---------------------------------------------------------

const SIN_MEDIDAS = "Ninguna medida del catálogo baja este componente. Aquí se baja el riesgo " +
  "reduciendo la pérdida: n_z/n_t, t_z, o separando la zona.";

function mostrarDesglose(d) {
  $("panel-desglose").hidden = false;
  const titulo = $("desglose-titulo");
  titulo.className = d.cumple ? "cumple" : "no-cumple";
  titulo.textContent = `${TITULOS[d.tipo]}   ${numero(d.total)} 1/año   ` +
    `(tolerable ${numero(d.R_T)})   ${d.cumple ? "Cumple" : "No cumple"}`;
  $("desglose-queda").textContent = `R${d.tipo} queda en`;
  const total = d.aportes.reduce((s, a) => s + a.valor, 0);
  const cuerpo = $("desglose-componentes");
  cuerpo.innerHTML = d.aportes.map((a, i) => `<tr data-i="${i}" tabindex="0">
    <td>${escapar(a.texto)}</td><td class="num">${numero(a.valor)}</td>
    <td class="num">${porcentaje(a.valor, total)}</td></tr>`).join("");
  const elegir = (i) => {
    cuerpo.querySelectorAll("tr").forEach((f) => f.classList.toggle("elegida", f.dataset.i === String(i)));
    const a = d.aportes[i];
    $("desglose-medidas-titulo").textContent = `Medidas que bajan ${a.componente} en este caso`;
    $("desglose-medidas").innerHTML = a.rebajas.length
      ? a.rebajas.map((r) => `<tr class="${r.cumple ? "cumple" : ""}"><td>${escapar(r.medida)}</td>
          <td class="num">${numero(r.componente)}</td><td class="num">${numero(r.total)}</td>
          <td class="num">${r.cumple ? "Sí, ya cumple" : "No, ella sola no"}</td></tr>`).join("")
      : `<tr><td colspan="4">${SIN_MEDIDAS}</td></tr>`;
  };
  cuerpo.querySelectorAll("tr").forEach((f) => f.addEventListener("click", () => elegir(Number(f.dataset.i))));
  if (d.aportes.length) elegir(0);
  else $("desglose-medidas").innerHTML = "";
  $("panel-desglose").scrollIntoView({behavior: "smooth", block: "start"});
}

// --- La pantalla completa -----------------------------------------------------------------

class Calculadora {
  constructor(firmaEsquema) {
    this.firmaEsquema = firmaEsquema;
    this.proyecto = new DatosProyecto($("datos-proyecto"), $("resumen-proyecto"));
    this.editor = new EditorCaso($("editor"));
    this.resultados = new PanelResultados();
    this.ultimo = null;          // {caso, datos}
    this.ocupado = false;

    $("b-nuevo").addEventListener("click", () => this.nuevo());
    $("b-abrir").addEventListener("click", () => $("archivo").click());
    $("archivo").addEventListener("change", (e) => this.abrirArchivo(e.target));
    $("b-guardar").addEventListener("click", () => this.trabajar("b-guardar", () => this.guardar()));
    $("b-calcular").addEventListener("click", () => this.trabajar("b-calcular", () => this.calcular()));
    $("espera-cerrar").addEventListener("click", () => espera.cerrar());
    $("espera-apoyar").addEventListener("click", () => {
      const caja = $("espera-nequi");
      const imagen = caja.querySelector("img");
      if (!imagen.getAttribute("src")) imagen.src = imagen.dataset.src;   // el QR se baja solo si lo piden
      caja.hidden = !caja.hidden;
      $("espera-apoyar").setAttribute("aria-expanded", String(!caja.hidden));
      if (!caja.hidden) registrar("apoyar");
    });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && espera.agradeciendo) espera.cerrar(); });
    $("b-informe").addEventListener("click", () => this.trabajar("b-informe", () => this.informe(), "Generando el informe…"));
    $("b-desglose").addEventListener("click", () => this.trabajar("b-desglose", () => this.deDondeViene(), "Probando cada medida de protección…"));
    $("b-ejemplo").addEventListener("click", () => this.pedirEjemplo("casa_rural", true));
    // La guía de tres pasos: cada paso lleva a su parte de la pantalla.
    document.querySelectorAll("#guia li").forEach((li, i) => {
      const ir = () => this.destinoDelPaso(i)?.scrollIntoView({behavior: "smooth", block: "center"});
      li.addEventListener("click", ir);
      li.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ir(); } });
    });
    // Los ejemplos del Anexo E están en el menú de la izquierda: aquí se abren sin recargar.
    document.querySelectorAll("a[data-ejemplo]").forEach((a) => a.addEventListener("click", (e) => {
      e.preventDefault();
      this.pedirEjemplo(a.dataset.ejemplo);
    }));
    // Cualquier cambio en el caso deja en gris el resultado que ya no le corresponde,
    // y se guarda como borrador (un momento después de dejar de escribir).
    for (const evento of ["input", "change"]) {
      $("editor").addEventListener(evento, () => this.resultados.marcarObsoleto());
      document.querySelectorAll('input[name="tipo"]').forEach((c) =>
        c.addEventListener(evento, () => this.resultados.marcarObsoleto()));
      $("calculadora").addEventListener(evento, () => this.guardarBorradorLuego());
      $("calculadora").addEventListener(evento, () => this.guiar());
    }
    // Al salir de la página (otro enlace, recargar) se guarda lo último.
    document.querySelectorAll('input[name="tipo"]').forEach((c) =>
      c.addEventListener("change", () => this.marcarRiesgos()));
    window.addEventListener("pagehide", () => this.guardarBorrador());
    this.recuperarBorrador();
    this.marcarRiesgos();
    this.guiar();
    // Desde «N_G en Colombia» llegan las coordenadas de una ciudad: /?lat=6.244&lon=-75.581
    const parametros = new URLSearchParams(location.search);
    if (parametros.has("lat") && parametros.has("lon")) {
      history.replaceState(null, "", location.pathname);
      this.irACoordenadas(parametros.get("lat"), parametros.get("lon"));
    }
    // Desde otra página, el ejemplo llega como /?ejemplo=E3_oficinas
    const ejemplo = parametros.get("ejemplo");
    if (ejemplo) {
      history.replaceState(null, "", location.pathname);
      this.pedirEjemplo(ejemplo);
    }
  }

  // Pone las coordenadas en el panel de N_G y busca el dato de la NASA.
  irACoordenadas(lat, lon) {
    const e = this.editor.emplazamiento;
    e.ponerModo("coordenadas");
    e.lat.poner(lat);
    e.lon.poner(lon);
    e.N_G.poner("");
    e.buscar();
    e.raiz.scrollIntoView({block: "center"});
  }

  // Abrir un ejemplo reemplaza lo escrito: se pregunta antes si hay algo.
  pedirEjemplo(archivo, calcular = false) {
    registrar("ejemplo");
    if (tieneDatos(this.editor.foto()) &&
        !confirm("Abrir el ejemplo reemplaza el caso que está escribiendo.\n¿Seguir?")) return;
    this.trabajar(null, async () => {
      await this.abrirEjemplo(archivo);
      if (!calcular) return;
      await this.calcular();
      decir("Este es un ejemplo resuelto de la norma. Cambie los datos por los de su caso y vuelva a calcular.");
    });
  }

  // --- la guía de primeros pasos --------------------------------------------------------

  // Qué parte de la pantalla corresponde a cada paso.
  destinoDelPaso(i) {
    return [this.editor.emplazamiento.raiz, $("editor").querySelector(".principales"),
            $("b-calcular")][i];
  }

  // Lo que le falta al paso que toca: [{el, texto}], el elemento a poner en rojo y cómo se llama.
  faltasDelPaso(paso) {
    const falta = [];
    const vacio = (elemento) => !(elemento?.value ?? "").trim();
    if (paso === 0) {
      const e = this.editor.emplazamiento;
      if (e.modo() === "coordenadas") {
        if (vacio(e.lat.entrada)) falta.push({el: e.lat.fila, texto: "latitud"});
        if (vacio(e.lon.entrada)) falta.push({el: e.lon.fila, texto: "longitud"});
        if (!falta.length && vacio(e.N_G.entrada)) falta.push({el: e.botonBuscar, texto: "pulse Buscar"});
      } else {
        if (vacio(e.fuente.fila.querySelector("input"))) falta.push({el: e.fuente.fila, texto: "fuente de N_G"});
        if (vacio(e.N_G.entrada)) falta.push({el: e.N_G.fila, texto: "N_G"});
      }
    } else if (paso === 1) {
      const filas = [...$("editor").querySelector(".pestanas-panel").querySelectorAll(".campo")];
      for (const rotulo of ["Longitud (L)", "Ancho (W)", "Altura (H)", "Localización (C_D)"]) {
        const fila = filas.find((f) => f.querySelector("label")?.textContent.trim() === rotulo);
        if (fila && vacio(fila.querySelector("input, select"))) falta.push({el: fila, texto: rotulo});
      }
      if (!this.editor.zonas.formularios.length) {
        falta.push({el: $("editor").querySelectorAll(".pestanas-barra button")[1], texto: "al menos 1 zona"});
      }
    }
    return falta;
  }

  // Marca los pasos que ya están hechos y resalta el que sigue (y su parte de la pantalla).
  actualizarGuia() {
    const f = this.editor.foto();
    const hechos = [
      this.editor.emplazamiento.N_G.entrada.value.trim() !== "",
      ["L", "W", "H"].every((c) => (f.estructura?.[c] ?? "") !== "") && (f.zonas || []).length > 0,
      Boolean(this.ultimo) && !this.resultados.obsoleto,
    ];
    const actual = hechos.indexOf(false);          // -1 si ya está todo
    document.querySelectorAll("#guia li").forEach((li, i) => {
      li.classList.toggle("hecho", hechos[i]);
      li.classList.toggle("actual", i === actual);
      if (i === actual) li.setAttribute("aria-current", "step"); else li.removeAttribute("aria-current");
    });
    document.querySelectorAll(".guiado").forEach((e) => e.classList.remove("guiado"));
    if (actual >= 0) this.destinoDelPaso(actual)?.classList.add("guiado");
    // En rojo, lo que falta del paso actual: en la guía y en el propio formulario.
    document.querySelectorAll(".falta").forEach((e) => e.classList.remove("falta"));
    document.querySelectorAll("#guia small").forEach((s) => {
      s.textContent = s.dataset.normal ??= s.textContent;
      s.classList.remove("falta-texto");
    });
    const faltas = actual >= 0 && actual < 2 ? this.faltasDelPaso(actual) : [];
    faltas.forEach((f) => f.el?.classList.add("falta"));
    if (faltas.length) {
      const s = document.querySelectorAll("#guia li")[actual].querySelector("small");
      s.textContent = `Falta: ${faltas.map((f) => f.texto).join(", ")}`;
      s.classList.add("falta-texto");
    }
  }

  // Lleva la pantalla al primer campo en rojo, para que se vea qué hay que llenar.
  irAlPrimerError() {
    const fila = document.querySelector(".campo.en-error");
    if (!fila) return;
    const panel = fila.closest(".pestanas-panel");          // si está en otra pestaña, se abre
    if (panel) {
      const botones = [...panel.parentElement.querySelectorAll(":scope > .pestanas-barra > button")];
      const paneles = [...panel.parentElement.querySelectorAll(":scope > .pestanas-panel")];
      botones[paneles.indexOf(panel)]?.click();
    }
    fila.scrollIntoView({behavior: "smooth", block: "center"});
    fila.querySelector("input, select")?.focus({preventScroll: true});
  }

  guiar() {
    cancelAnimationFrame(this.cuadroGuia);
    this.cuadroGuia = requestAnimationFrame(() => this.actualizarGuia());
  }

  // --- borrador --------------------------------------------------------------

  foto() {
    return {
      esquema: this.firmaEsquema,
      tipos: this.tipos(),
      proyecto: this.proyecto.foto(),
      editor: this.editor.foto(),
    };
  }

  guardarBorrador() {
    clearTimeout(this.temporizador);
    almacen.guardar(CLAVE_BORRADOR, this.foto());
  }

  guardarBorradorLuego() {
    clearTimeout(this.temporizador);
    this.temporizador = setTimeout(() => this.guardarBorrador(), 400);
  }

  recuperarBorrador() {
    const foto = almacen.leer(CLAVE_BORRADOR);
    if (!foto) return;
    if (foto.esquema !== this.firmaEsquema) {
      almacen.borrar(CLAVE_BORRADOR);
      decir("Las tablas de la norma cambiaron desde la última visita: el borrador anterior no se pudo recuperar.");
      return;
    }
    try {
      document.querySelectorAll('input[name="tipo"]').forEach((c) => {
        c.checked = (foto.tipos || [1]).includes(Number(c.value));
      });
      this.proyecto.ponerFoto(foto.proyecto);
      this.editor.ponerFoto(foto.editor || {});
      if (tieneDatos(foto.editor)) decir("Se recuperó el caso que estaba escribiendo (se guarda solo en este navegador).");
    } catch (error) {
      almacen.borrar(CLAVE_BORRADOR);
      this.editor.construir();
      decir("No se pudo recuperar el borrador anterior.");
    }
  }

  // Las pestañas R1–R4 de las zonas se apagan si ese riesgo no está marcado en «Evaluar».
  marcarRiesgos() {
    const tipos = this.tipos();
    for (const t of [1, 2, 3, 4]) document.body.classList.toggle(`sin-r${t}`, !tipos.includes(t));
  }

  tipos() {
    const elegidos = [...document.querySelectorAll('input[name="tipo"]:checked')].map((c) => Number(c.value));
    return elegidos.length ? elegidos : [1];
  }

  // `mensaje`: si se da, sale la ventanita «cargando» mientras dure la acción.
  async trabajar(id, accion, mensaje = "") {
    if (this.ocupado) return;
    this.ocupado = true;
    const boton = id ? $(id) : null;
    if (boton) boton.disabled = true;
    document.body.classList.add("trabajando");
    if (mensaje) espera.mostrar(mensaje);
    try {
      await accion();
    } catch (error) {
      if (error instanceof DatoFaltante) decir(error.message, true);
      else decir(`Algo falló: ${error.message}`, true);
    } finally {
      this.ocupado = false;
      if (boton) boton.disabled = false;
      document.body.classList.remove("trabajando");
      espera.ocultar();
    }
  }

  async calcular() {
    registrar("calcular");
    decir("Calculando…");
    let caso;
    try {
      caso = await this.editor.caso(this.tipos());
    } catch (error) {
      this.resultados.limpiar();
      this.ultimo = null;
      this.irAlPrimerError();
      throw new DatoFaltante(`Faltan datos:\n\n${error.message}`);
    }
    const datos = await (await postJson("/api/evaluar", caso)).json();
    this.editor.emplazamiento.usado(datos.N_G);
    this.resultados.mostrar(datos);
    $("panel-desglose").hidden = true;
    this.ultimo = {caso, datos};
    this.guiar();
    decir("Listo.");
    $("panel-resultados").scrollIntoView({behavior: "smooth", block: "start"});
    return this.ultimo;
  }

  // El resultado vigente, recalculándolo si los datos ya no son esos.
  async alDia() {
    if (!this.ultimo || this.resultados.obsoleto) return this.calcular();
    return this.ultimo;
  }

  nuevo() {
    if (!confirm("Se va a borrar todo lo escrito y los resultados.\n¿Seguir?")) return;
    this.editor.construir();
    this.proyecto.ponerDatos({});
    this.resultados.limpiar();
    $("panel-desglose").hidden = true;
    this.ultimo = null;
    this.guardarBorrador();
    this.guiar();
    decir("Caso nuevo.");
  }

  async abrirDatos(datos, nombre) {
    await this.ponerAbierto(await (await postJson("/api/abrir", datos)).json(), nombre);
  }

  async ponerAbierto(abierto, nombre) {
    const tipos = Object.keys(abierto.por_tipo).map(Number);
    document.querySelectorAll('input[name="tipo"]').forEach((c) => { c.checked = tipos.includes(Number(c.value)); });
    this.marcarRiesgos();
    this.resultados.limpiar();
    $("panel-desglose").hidden = true;
    this.ultimo = null;
    if (abierto.proyecto) this.proyecto.ponerDatos(abierto.proyecto);
    try {
      this.editor.poner(abierto);
    } catch (error) {
      throw new DatoFaltante(`Se abrió «${nombre}», pero hay datos que revisar:\n\n${error.message}`);
    } finally {
      this.guardarBorrador();
    }
    this.guiar();
    decir(`Caso «${nombre}» abierto.`);
  }

  async abrirEjemplo(archivo) {
    const abierto = await (await pedir(`/api/ejemplos/${encodeURIComponent(archivo)}/abierto`)).json();
    await this.ponerAbierto(abierto, archivo);
  }

  async abrirArchivo(entrada) {
    const archivo = entrada.files[0];
    entrada.value = "";
    if (!archivo) return;
    await this.trabajar("b-abrir", async () => {
      let datos;
      try {
        datos = JSON.parse(await archivo.text());
      } catch (error) {
        throw new DatoFaltante(`No se pudo abrir «${archivo.name}»: no es JSON válido.`);
      }
      await this.abrirDatos(datos, archivo.name);
    });
  }

  async guardar() {
    let caso;
    try {
      caso = await this.editor.caso(this.tipos());
    } catch (error) {
      throw new DatoFaltante(`Faltan datos:\n\n${error.message}`);
    }
    const nombre = (this.proyecto.leer().Proyecto || "caso").replace(/[^\w\- áéíóúñÁÉÍÓÚÑ]/g, "") || "caso";
    // Los datos del proyecto van en el archivo: el motor y el programa de escritorio los ignoran.
    caso.proyecto = this.proyecto.leer();
    descargar(new Blob([JSON.stringify(caso, null, 2)], {type: "application/json"}), `${nombre}.json`);
    decir("Caso guardado. Se puede abrir aquí o en el programa de escritorio.");
  }

  // Recalcula ANTES de escribir: el informe no puede mezclar datos nuevos con riesgos viejos.
  async informe() {
    registrar("informe");
    const {caso} = await this.alDia();
    decir("Generando el informe: buscando medidas de protección y dibujando las figuras…");
    const respuesta = await postJson("/api/informe", {caso, proyecto: this.proyecto.leer()});
    descargar(await respuesta.blob(), "Memoria de calculo.pdf");
    decir("Informe generado.");
    espera.agradecer();
  }

  async deDondeViene() {
    const {caso} = await this.alDia();
    const tipo = this.resultados.riesgoParaDesglose();
    decir(`Probando cada medida sobre R${tipo}…`);
    const d = await (await postJson(`/api/desglose?tipo=${tipo}`, caso)).json();
    mostrarDesglose(d);
    decir("");
  }
}

// ¿Hay algo escrito en el editor? (los valores por defecto no cuentan)
function tieneDatos(e = {}) {
  return Boolean((e.zonas || []).length || (e.lineas || []).length ||
    ["L", "W", "H"].some((c) => (e.estructura?.[c] ?? "") !== ""));
}

function descargar(blob, nombre) {
  const enlace = document.createElement("a");
  enlace.href = URL.createObjectURL(blob);
  enlace.download = nombre;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 1000);
}

// Las tablas de la norma: de la caché del navegador si ya están (abre al instante) y,
// en todo caso, se piden al servidor por detrás para la próxima visita.
async function esquemaFresco() {
  const texto = await (await pedir("/api/esquema")).text();
  almacen.guardar(CLAVE_ESQUEMA, {texto});
  return texto;
}

async function arrancar() {
  const enCache = almacen.leer(CLAVE_ESQUEMA)?.texto;
  let texto = enCache;
  try {
    if (!texto) texto = await esquemaFresco();
    else esquemaFresco().catch(() => { /* sin red: sirve la copia */ });
    configurar(JSON.parse(texto));
  } catch (error) {
    $("cargando").textContent = `No se pudieron cargar las tablas de la norma: ${error.message}`;
    $("cargando").className = "error";
    return;
  }
  $("cargando").hidden = true;
  $("calculadora").hidden = false;
  window.calculadora = new Calculadora(huella(texto));
}

arrancar();
