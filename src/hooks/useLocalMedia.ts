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

async function obtenerStream(): Promise<MediaStream> {
  const md = navigator.mediaDevices;
  try {
    return await md.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' },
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
    const pistas = streamRef.current?.getVideoTracks() ?? [];
    if (pistas.length === 0) return;
    const encender = !pistas[0].enabled;
    pistas.forEach((t) => (t.enabled = encender));
    setCamara(encender);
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
