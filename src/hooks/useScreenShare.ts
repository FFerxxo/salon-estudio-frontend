import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Compartir pantalla (US-14).
 * - `inactivo`: no se comparte nada.
 * - `eligiendo`: el navegador muestra su ventana para elegir qué compartir.
 * - `compartiendo`: hay una pista de pantalla lista para enviar.
 * - `error`: el sistema no dio permiso (p. ej. macOS sin permiso de grabar pantalla).
 * Si la persona cancela la ventana del navegador, se vuelve a `inactivo` sin cambios en la sala.
 */
export type EstadoPantalla = 'inactivo' | 'eligiendo' | 'compartiendo' | 'error';

export interface UseScreenShareResult {
  /** El navegador permite compartir pantalla (en celular casi nunca). */
  soportado: boolean;
  estado: EstadoPantalla;
  compartiendo: boolean;
  /** Pista de video de la pantalla mientras se comparte. */
  pista: MediaStreamTrack | null;
  iniciar: () => Promise<void>;
  detener: () => void;
  cerrarError: () => void;
}

export function soportaCompartirPantalla(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getDisplayMedia === 'function'
  );
}

/** Cancelar la ventana del navegador no es un error: Chrome y Firefox lo reportan como NotAllowedError. */
function esCancelacion(err: unknown): boolean {
  const e = err as { name?: string; message?: string } | null;
  if (e?.name === 'AbortError') return true;
  if (e?.name !== 'NotAllowedError') return false;
  // Si lo negó el sistema operativo (no la persona), el mensaje lo dice.
  return !/system/i.test(e.message ?? '');
}

export function useScreenShare(): UseScreenShareResult {
  const [estado, setEstado] = useState<EstadoPantalla>('inactivo');
  const [pista, setPista] = useState<MediaStreamTrack | null>(null);
  const pistaRef = useRef<MediaStreamTrack | null>(null);
  const vivoRef = useRef(true);

  const detener = useCallback(() => {
    const actual = pistaRef.current;
    pistaRef.current = null;
    if (actual) {
      actual.onended = null;
      actual.stop();
    }
    setPista(null);
    setEstado((e) => (e === 'error' ? e : 'inactivo'));
  }, []);

  const iniciar = useCallback(async () => {
    if (!soportaCompartirPantalla() || pistaRef.current) return;
    setEstado('eligiendo');
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const nueva = stream.getVideoTracks()[0];
      if (!vivoRef.current || !nueva) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      // «Dejar de compartir» del navegador termina la pista: vuelve la cámara.
      nueva.onended = () => {
        if (pistaRef.current === nueva) detener();
      };
      pistaRef.current = nueva;
      setPista(nueva);
      setEstado('compartiendo');
    } catch (err) {
      if (!vivoRef.current) return;
      setEstado(esCancelacion(err) ? 'inactivo' : 'error');
    }
  }, [detener]);

  const cerrarError = useCallback(() => setEstado('inactivo'), []);

  useEffect(() => {
    vivoRef.current = true;
    return () => {
      vivoRef.current = false;
      pistaRef.current?.stop();
      pistaRef.current = null;
    };
  }, []);

  return {
    soportado: soportaCompartirPantalla(),
    estado,
    compartiendo: estado === 'compartiendo' && pista !== null,
    pista,
    iniciar,
    detener,
    cerrarError,
  };
}
