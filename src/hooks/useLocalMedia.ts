import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Cámara y micrófono propios (US-12).
 * - `pidiendo`: el navegador muestra su ventana de permiso.
 * - `listo`: hay audio y/o video.
 * - `denegado`: la persona (o el navegador) bloqueó el permiso.
 * - `sin-dispositivo`: no hay cámara ni micrófono conectados.
 * - `no-soportado`: el navegador no permite usar cámara y micrófono (p. ej. sin HTTPS).
 * - `error`: otro problema (la cámara la está usando otra aplicación, etc.).
 */
export type EstadoMedia =
  | 'inactivo'
  | 'pidiendo'
  | 'listo'
  | 'denegado'
  | 'sin-dispositivo'
  | 'no-soportado'
  | 'error';

export interface UseLocalMediaResult {
  stream: MediaStream | null;
  estado: EstadoMedia;
  microfono: boolean;
  camara: boolean;
  /** Hay pista de audio / video para poder encender (aunque esté apagada). */
  tieneMicrofono: boolean;
  tieneCamara: boolean;
  pedir: () => Promise<void>;
  alternarMicrofono: () => void;
  alternarCamara: () => void;
  /** Apaga cámara y micrófono por completo (al salir de la sala). */
  detener: () => void;
}

function clasificarError(err: unknown): EstadoMedia {
  const nombre = (err as { name?: string } | null)?.name ?? '';
  if (nombre === 'NotAllowedError' || nombre === 'SecurityError' || nombre === 'PermissionDeniedError') {
    return 'denegado';
  }
  if (nombre === 'NotFoundError' || nombre === 'DevicesNotFoundError' || nombre === 'OverconstrainedError') {
    return 'sin-dispositivo';
  }
  if (nombre === 'NotSupportedError' || nombre === 'TypeError') {
    return 'no-soportado';
  }
  return 'error';
}

/** Tamaño de video que se pide a la cámara (también al volver a prenderla). */
const VIDEO_IDEAL: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' };

async function obtenerStream(): Promise<MediaStream> {
  const md = navigator.mediaDevices;
  try {
    return await md.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: VIDEO_IDEAL,
    });
  } catch (err) {
    // Si falta la cámara o el micrófono, se intenta con lo que haya.
    if (clasificarError(err) !== 'sin-dispositivo') throw err;
    try {
      return await md.getUserMedia({ audio: true });
    } catch {
      return await md.getUserMedia({ video: true });
    }
  }
}

export function useLocalMedia(activo: boolean): UseLocalMediaResult {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [estado, setEstado] = useState<EstadoMedia>('inactivo');
  const [microfono, setMicrofono] = useState(false);
  const [camara, setCamara] = useState(false);
  const streamRef = useRef<MediaStream | null>(null);
  const vivoRef = useRef(true);
  /** Hay una petición de cámara en curso (evita pedirla dos veces con doble clic). */
  const pidiendoCamaraRef = useRef(false);

  const detener = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setStream(null);
    setMicrofono(false);
    setCamara(false);
    setEstado('inactivo');
  }, []);

  const pedir = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setEstado('no-soportado');
      return;
    }
    setEstado('pidiendo');
    try {
      const nuevo = await obtenerStream();
      if (!vivoRef.current) {
        nuevo.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = nuevo;
      setStream(nuevo);
      setMicrofono(nuevo.getAudioTracks().length > 0);
      setCamara(nuevo.getVideoTracks().length > 0);
      setEstado('listo');
    } catch (err) {
      if (!vivoRef.current) return;
      setEstado(clasificarError(err));
    }
  }, []);

  useEffect(() => {
    vivoRef.current = true;
    if (activo) void pedir();
    return () => {
      vivoRef.current = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [activo, pedir]);

  const alternarMicrofono = useCallback(() => {
    const pistas = streamRef.current?.getAudioTracks() ?? [];
    if (pistas.length === 0) return;
    const encender = !pistas[0].enabled;
    pistas.forEach((t) => (t.enabled = encender));
    setMicrofono(encender);
  }, []);

  const alternarCamara = useCallback(() => {
    const actual = streamRef.current;
    const pistas = actual?.getVideoTracks() ?? [];
    if (!actual || pistas.length === 0 || pidiendoCamaraRef.current) return;
    const encendida = pistas.some((t) => t.enabled && t.readyState === 'live');

    if (encendida) {
      // Apagar de verdad: se suelta la cámara para que el navegador y el equipo
      // dejen de usarla (se apaga la luz de la cámara). Los demás ven el avatar
      // porque la presencia avisa camara: false.
      pistas.forEach((t) => {
        t.enabled = false;
        t.stop();
      });
      setCamara(false);
      return;
    }

    // Prender otra vez: se pide solo el video y se junta con el audio que ya había.
    pidiendoCamaraRef.current = true;
    void (async () => {
      try {
        const nuevo = await navigator.mediaDevices.getUserMedia({ video: VIDEO_IDEAL });
        const pista = nuevo.getVideoTracks()[0];
        if (!vivoRef.current || streamRef.current !== actual || !pista) {
          nuevo.getTracks().forEach((t) => t.stop());
          return;
        }
        const combinado = new MediaStream([...actual.getAudioTracks(), pista]);
        streamRef.current = combinado;
        setStream(combinado);
        setCamara(true);
      } catch (err) {
        if (vivoRef.current) setEstado(clasificarError(err));
      } finally {
        pidiendoCamaraRef.current = false;
      }
    })();
  }, []);

  return {
    stream,
    estado,
    microfono,
    camara,
    tieneMicrofono: Boolean(stream?.getAudioTracks().length),
    tieneCamara: Boolean(stream?.getVideoTracks().length),
    pedir,
    alternarMicrofono,
    alternarCamara,
    detener,
  };
}
