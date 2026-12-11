import { useCallback, useEffect, useRef, useState } from 'react';
import {
  crearConexionTiempoReal,
  MENSAJES_CONEXION,
  SIN_RESPUESTA,
  type AckRespuesta,
  type ErrorConexion,
  type HistorialRespuesta,
  type Mensaje,
  type Participante,
  type RealtimeConnection,
  type UnirseRespuesta,
} from '../services/realtime';
import { useLiveAnnouncement } from './useLiveAnnouncement';

export type EstadoConexion =
  | 'sin-servidor'
  | 'conectando'
  | 'conectado'
  | 'reconectando'
  | 'error';

export type EstadoHistorial = 'cargando' | 'listo' | 'error';

/** Lo que se avisa a la sala con `presencia:estado` (US-13, US-14). */
export interface EstadoPresencia {
  microfono: boolean;
  camara: boolean;
  pantalla?: boolean;
}

export interface ErrorDeConexion {
  codigo: string;
  mensaje: string;
}

export interface UseRoomRealtimeResult {
  estado: EstadoConexion;
  errorConexion: ErrorDeConexion | null;
  /** La sala no existe para el servidor de tiempo real (ID inválido o eliminada). */
  salaNoEncontrada: boolean;
  /** El anfitrión eliminó la sala mientras estabas conectado (evento o rechazo al enviar). */
  salaEliminada: boolean;
  /** Último cambio de nombre recibido en vivo por `sala:actualizada`. */
  salaActualizada: { salaId: string; nombre: string } | null;
  participantes: Participante[];
  mensajes: Mensaje[];
  historial: EstadoHistorial;
  hayMas: boolean;
  cargandoAnteriores: boolean;
  anuncioSala: string;
  anuncioChat: string;
  enviar: (texto: string) => Promise<AckRespuesta<{ mensaje: Mensaje }>>;
  /** Carga la página anterior; devuelve cuántos mensajes llegaron o null si falló. */
  cargarAnteriores: () => Promise<number | null>;
  reintentarHistorial: () => void;
  reintentarConexion: () => void;
  salir: () => void;
  /** Conexión activa, para la señalización WebRTC (null antes de entrar a la sala). */
  conexion: RealtimeConnection | null;
  /** socketId propio en la sala actual. */
  miSocketId: string | null;
  /** Avisa a la sala si tu micrófono o cámara están encendidos (`presencia:estado`). */
  cambiarPresencia: (estado: EstadoPresencia) => void;
}

export const LARGO_MAXIMO_MENSAJE = 1000;

const formatoHora = new Intl.DateTimeFormat('es-CO', {
  hour: 'numeric',
  minute: '2-digit',
});

/** «3:45 p. m.» a partir de la fecha ISO del mensaje. */
export function formatearHora(iso: string): string {
  const fecha = new Date(iso);
  if (Number.isNaN(fecha.getTime())) return '';
  return formatoHora.format(fecha);
}

/** Une dos listas de mensajes sin repetir y en orden cronológico. */
export function unirMensajes(actuales: Mensaje[], nuevos: Mensaje[]): Mensaje[] {
  const porId = new Map<string, Mensaje>();
  for (const m of actuales) porId.set(m.id, m);
  for (const m of nuevos) porId.set(m.id, m);
  return Array.from(porId.values()).sort((a, b) =>
    a.creadoEn === b.creadoEn ? a.id.localeCompare(b.id) : a.creadoEn < b.creadoEn ? -1 : 1
  );
}

function nombreAutor(m: Mensaje): string {
  return m.autorEliminado ? 'Cuenta eliminada' : `@${m.autorUsername}`;
}

/** Texto que lee el lector de pantalla para un mensaje: autor, hora y texto. */
export function textoAccesibleMensaje(m: Mensaje): string {
  return `${nombreAutor(m)}, ${formatearHora(m.creadoEn)}: ${m.texto}`;
}

/**
 * Conecta la sala al servidor de tiempo real (SDECG6-50).
 * En cada conexión, también al reconectar, entra de nuevo a la sala y pide el historial.
 */
export function useRoomRealtime(
  salaId: string | undefined,
  usuarioUid: string | null | undefined,
  activo = true
): UseRoomRealtimeResult {
  const [estado, setEstado] = useState<EstadoConexion>('conectando');
  const [errorConexion, setErrorConexion] = useState<ErrorDeConexion | null>(null);
  const [salaNoEncontrada, setSalaNoEncontrada] = useState(false);
  const [salaEliminada, setSalaEliminada] = useState(false);
  const [salaActualizada, setSalaActualizada] = useState<{ salaId: string; nombre: string } | null>(
    null
  );
  const [participantes, setParticipantes] = useState<Participante[]>([]);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [historial, setHistorial] = useState<EstadoHistorial>('cargando');
  const [hayMas, setHayMas] = useState(false);
  const [cargandoAnteriores, setCargandoAnteriores] = useState(false);
  const [anuncioSala, anunciarSala] = useLiveAnnouncement();
  const [anuncioChat, anunciarChat] = useLiveAnnouncement();
  const [conexionActiva, setConexionActiva] = useState<RealtimeConnection | null>(null);
  const [miSocketId, setMiSocketId] = useState<string | null>(null);
  const presenciaRef = useRef<EstadoPresencia | null>(null);
  const participantesRef = useRef<Participante[]>([]);
  participantesRef.current = participantes;

  const conexionRef = useRef<RealtimeConnection | null>(null);
  const yaSalioRef = useRef(false);
  const renovoTokenRef = useRef(false);
  const mensajesRef = useRef<Mensaje[]>([]);
  const uidRef = useRef(usuarioUid);
  uidRef.current = usuarioUid;

  const actualizarMensajes = useCallback((siguiente: (prev: Mensaje[]) => Mensaje[]) => {
    setMensajes((prev) => {
      const nuevos = siguiente(prev);
      mensajesRef.current = nuevos;
      return nuevos;
    });
  }, []);

  const pedirHistorial = useCallback(
    async (conexion: RealtimeConnection, id: string) => {
      setHistorial((prev) => (mensajesRef.current.length > 0 ? prev : 'cargando'));
      const res = await conexion.request<HistorialRespuesta>('chat:historial', { salaId: id });
      if (!res.ok) {
        if (res.codigo === 'SALA_NO_ENCONTRADA') {
          yaSalioRef.current = true;
          setSalaEliminada(true);
        }
        setHistorial('error');
        return;
      }
      const teniaMensajes = mensajesRef.current.length > 0;
      actualizarMensajes((prev) => unirMensajes(prev, res.mensajes));
      if (!teniaMensajes) setHayMas(res.hayMas);
      setHistorial('listo');
    },
    [actualizarMensajes]
  );

  useEffect(() => {
    if (!activo || !salaId) return;

    const conexion = crearConexionTiempoReal();
    if (!conexion) {
      setEstado('sin-servidor');
      return;
    }
    conexionRef.current = conexion;
    yaSalioRef.current = false;
    renovoTokenRef.current = false;
    let vivo = true;

    const alConectar = () => {
      if (!vivo) return;
      setEstado('conectando');
      setErrorConexion(null);
      void (async () => {
        const res = await conexion.request<UnirseRespuesta>('sala:unirse', { salaId });
        if (!vivo) return;
        if (!res.ok) {
          if (res.codigo === 'SALA_NO_ENCONTRADA') {
            setSalaNoEncontrada(true);
          } else {
            setErrorConexion({ codigo: res.codigo, mensaje: res.error });
          }
          setEstado('error');
          return;
        }
        renovoTokenRef.current = false;
        setParticipantes(res.participantes ?? []);
        setMiSocketId(conexion.id ?? null);
        setConexionActiva(conexion);
        setEstado('conectado');
        // Al reconectar, el servidor no recuerda tu micrófono y cámara: se le vuelven a contar.
        if (presenciaRef.current) {
          void conexion.request('presencia:estado', { salaId, ...presenciaRef.current });
        }
        await pedirHistorial(conexion, salaId);
      })();
    };

    const alDesconectar = (razon?: string) => {
      if (!vivo || razon === 'io client disconnect') return;
      setEstado('reconectando');
    };

    const alFallarConexion = (err: ErrorConexion) => {
      if (!vivo) return;
      const codigo = err?.message || 'ERROR_SERVIDOR';
      if (codigo === 'SESION_INVALIDA' && !renovoTokenRef.current) {
        // Token vencido: se pide uno nuevo y se reintenta una sola vez.
        renovoTokenRef.current = true;
        conexion.renovarToken();
        conexion.connect();
        return;
      }
      const conocido = MENSAJES_CONEXION[codigo];
      if (!conocido) {
        // Error de red: Socket.IO sigue reintentando solo.
        setEstado('reconectando');
        return;
      }
      setErrorConexion({ codigo, mensaje: err?.data?.mensaje || conocido });
      setEstado('error');
    };

    const alRecibirParticipantes = (datos: { salaId: string; participantes: Participante[] }) => {
      if (datos?.salaId !== salaId) return;
      setParticipantes(datos.participantes ?? []);
    };

    const alEntrar = (datos: { salaId: string; participante: Participante }) => {
      if (datos?.salaId !== salaId || !datos.participante) return;
      anunciarSala(`@${datos.participante.username} entró a la sala`);
    };

    const alSalir = (datos: { salaId: string; username: string; uid: string; socketId?: string }) => {
      if (datos?.salaId !== salaId) return;
      // Se quita de una vez para cerrar su video (TS-03), sin esperar la lista nueva.
      if (datos.socketId) {
        setParticipantes((prev) => prev.filter((p) => p.socketId !== datos.socketId));
      }
      anunciarSala(`@${datos.username} salió de la sala`);
    };

    const alRecibirMensaje = (m: Mensaje) => {
      if (!m || m.salaId !== salaId) return;
      actualizarMensajes((prev) => unirMensajes(prev, [m]));
      setHistorial('listo');
      if (m.autorUid !== uidRef.current) {
        anunciarChat(textoAccesibleMensaje(m));
      }
    };

    const alActualizarPresencia = (datos: {
      salaId: string;
      socketId: string;
      microfono: boolean;
      camara: boolean;
      pantalla?: boolean;
    }) => {
      if (datos?.salaId !== salaId || !datos.socketId) return;
      const antes = participantesRef.current.find((p) => p.socketId === datos.socketId);
      const pantalla = Boolean(datos.pantalla);
      // Se anuncia quién empieza o deja de presentar (US-14), sin mover el foco.
      if (antes && Boolean(antes.pantalla) !== pantalla && antes.uid !== uidRef.current) {
        anunciarSala(
          pantalla ? `@${antes.username} está presentando` : `@${antes.username} dejó de presentar`
        );
      }
      setParticipantes((prev) =>
        prev.map((p) =>
          p.socketId === datos.socketId
            ? { ...p, microfono: Boolean(datos.microfono), camara: Boolean(datos.camara), pantalla }
            : p
        )
      );
    };

    const alActualizarSala = (datos: { salaId: string; nombre: string }) => {
      if (datos?.salaId !== salaId) return;
      const nombre = typeof datos.nombre === 'string' ? datos.nombre.trim() : '';
      if (!nombre) return;
      setSalaActualizada({ salaId: datos.salaId, nombre });
    };

    const alEliminarSala = (datos: { salaId: string }) => {
      if (datos?.salaId !== salaId) return;
      yaSalioRef.current = true;
      setSalaEliminada(true);
    };

    conexion.on('connect', alConectar);
    conexion.on('disconnect', alDesconectar);
    conexion.on('connect_error', alFallarConexion);
    conexion.on('sala:participantes', alRecibirParticipantes);
    conexion.on('sala:participante-entro', alEntrar);
    conexion.on('sala:participante-salio', alSalir);
    conexion.on('chat:mensaje', alRecibirMensaje);
    conexion.on('sala:actualizada', alActualizarSala);
    conexion.on('presencia:actualizada', alActualizarPresencia);
    conexion.on('sala:eliminada', alEliminarSala);
    setEstado('conectando');
    conexion.connect();

    return () => {
      vivo = false;
      conexion.off('connect', alConectar);
      conexion.off('disconnect', alDesconectar);
      conexion.off('connect_error', alFallarConexion);
      conexion.off('sala:participantes', alRecibirParticipantes);
      conexion.off('sala:participante-entro', alEntrar);
      conexion.off('sala:participante-salio', alSalir);
      conexion.off('chat:mensaje', alRecibirMensaje);
      conexion.off('sala:actualizada', alActualizarSala);
      conexion.off('presencia:actualizada', alActualizarPresencia);
      conexion.off('sala:eliminada', alEliminarSala);
      if (!yaSalioRef.current && conexion.connected) {
        void conexion.request('sala:salir', { salaId });
      }
      conexion.disconnect();
      conexionRef.current = null;
      setConexionActiva(null);
      setMiSocketId(null);
      mensajesRef.current = [];
      setMensajes([]);
      setParticipantes([]);
      setHayMas(false);
      setSalaNoEncontrada(false);
      setSalaEliminada(false);
      setSalaActualizada(null);
    };
  }, [activo, salaId, pedirHistorial, actualizarMensajes, anunciarSala, anunciarChat]);

  const enviar = useCallback(
    async (texto: string): Promise<AckRespuesta<{ mensaje: Mensaje }>> => {
      const conexion = conexionRef.current;
      const limpio = texto.trim();
      if (!limpio) {
        return { ok: false, codigo: 'MENSAJE_VACIO', error: 'Escribe un mensaje antes de enviarlo.' };
      }
      if (!conexion || !salaId || !conexion.connected) {
        return {
          ok: false,
          codigo: 'SIN_CONEXION',
          error: 'No hay conexión. Revisa tu internet e inténtalo de nuevo.',
        };
      }
      const enviadoMs = Date.now();
      const idsAntes = new Set(mensajesRef.current.map((m) => m.id));
      const res = await conexion.request<{ mensaje: Mensaje }>('chat:enviar', {
        salaId,
        texto: limpio,
      });
      if (res.ok && res.mensaje) {
        actualizarMensajes((prev) => unirMensajes(prev, [res.mensaje]));
        return res;
      }
      if (!res.ok && res.codigo === 'SALA_NO_ENCONTRADA') {
        yaSalioRef.current = true;
        setSalaEliminada(true);
        return res;
      }
      // Si el servidor guardó el mensaje pero el ack no llegó a tiempo, se evita duplicarlo al reintentar.
      if (!res.ok && res.codigo === SIN_RESPUESTA.codigo) {
        const historialRes = await conexion.request<HistorialRespuesta>('chat:historial', {
          salaId,
        });
        if (historialRes.ok) {
          const encontrado = historialRes.mensajes.find(
            (m) =>
              !idsAntes.has(m.id) &&
              m.autorUid === uidRef.current &&
              m.texto.trim() === limpio &&
              Date.parse(m.creadoEn) >= enviadoMs
          );
          if (encontrado) {
            actualizarMensajes((prev) => unirMensajes(prev, historialRes.mensajes));
            setHistorial('listo');
            return { ok: true, mensaje: encontrado };
          }
        }
      }
      return res;
    },
    [salaId, actualizarMensajes]
  );

  const cargarAnteriores = useCallback(async (): Promise<number | null> => {
    const conexion = conexionRef.current;
    const masViejo = mensajesRef.current[0];
    if (!conexion || !salaId || !masViejo) return null;
    setCargandoAnteriores(true);
    const res = await conexion.request<HistorialRespuesta>('chat:historial', {
      salaId,
      antesDe: masViejo.creadoEn,
    });
    setCargandoAnteriores(false);
    if (!res.ok) {
      if (res.codigo === 'SALA_NO_ENCONTRADA') {
        yaSalioRef.current = true;
        setSalaEliminada(true);
      }
      return null;
    }
    actualizarMensajes((prev) => unirMensajes(res.mensajes, prev));
    setHayMas(res.hayMas);
    return res.mensajes.length;
  }, [salaId, actualizarMensajes]);

  const reintentarHistorial = useCallback(() => {
    const conexion = conexionRef.current;
    if (conexion && salaId) void pedirHistorial(conexion, salaId);
  }, [salaId, pedirHistorial]);

  const reintentarConexion = useCallback(() => {
    const conexion = conexionRef.current;
    if (!conexion) return;
    renovoTokenRef.current = false;
    setErrorConexion(null);
    setEstado('conectando');
    conexion.connect();
  }, []);

  const salir = useCallback(() => {
    const conexion = conexionRef.current;
    if (!conexion || !salaId || yaSalioRef.current) return;
    yaSalioRef.current = true;
    if (conexion.connected) {
      void conexion.request('sala:salir', { salaId });
    }
  }, [salaId]);

  const cambiarPresencia = useCallback(
    (estadoMedia: EstadoPresencia) => {
      presenciaRef.current = estadoMedia;
      const conexion = conexionRef.current;
      if (!conexion || !salaId || !conexion.connected || yaSalioRef.current) return;
      const miId = conexion.id;
      if (miId) {
        setParticipantes((prev) =>
          prev.map((p) => (p.socketId === miId ? { ...p, ...estadoMedia } : p))
        );
      }
      void conexion.request('presencia:estado', { salaId, ...estadoMedia });
    },
    [salaId]
  );

  return {
    estado,
    errorConexion,
    salaNoEncontrada,
    salaEliminada,
    salaActualizada,
    participantes,
    mensajes,
    historial,
    hayMas,
    cargandoAnteriores,
    anuncioSala,
    anuncioChat,
    enviar,
    cargarAnteriores,
    reintentarHistorial,
    reintentarConexion,
    salir,
    conexion: conexionActiva,
    miSocketId,
    cambiarPresencia,
  };
}
