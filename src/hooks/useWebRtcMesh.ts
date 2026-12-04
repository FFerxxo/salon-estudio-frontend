import { useCallback, useEffect, useRef, useState } from 'react';
import { type Participante, type RealtimeConnection } from '../services/realtime';

/**
 * Malla de conexiones WebRTC de la sala (US-12, con la señalización de TS-03).
 *
 * Cada par de personas se conecta directo (P2P). La señalización pasa por el
 * servidor de tiempo real con estos eventos (ver realtime/docs/EVENTOS.md, sección 4):
 *   cliente → servidor: `webrtc:oferta` | `webrtc:respuesta` { salaId, para, sdp } (sdp es texto)
 *                       `webrtc:candidato` { salaId, para, candidato }
 *   servidor → cliente: los mismos eventos con `de` en vez de `para`.
 *
 * Regla de la malla: quien acaba de entrar envía la oferta a todos los que ya
 * estaban (la lista del ack de `sala:unirse`). Los que ya estaban esperan esa
 * oferta y responden. Así nunca ofrecen dos a la vez.
 * Las pistas se envían con `replaceTrack`, así se puede prender la cámara
 * después de conectar sin renegociar.
 */

export type EstadoPar = 'conectando' | 'conectado' | 'fallo';

export interface UseWebRtcMeshResult {
  /** Video y audio de cada persona, por socketId. */
  streams: Record<string, MediaStream>;
  estados: Record<string, EstadoPar>;
}

interface Par {
  pc: RTCPeerConnection;
  inicia: boolean;
  pendientes: RTCIceCandidateInit[];
  pistas: MediaStreamTrack[];
}

/** Largo máximo del SDP que acepta el servidor. */
export const LARGO_MAXIMO_SDP = 20000;

const ICE_POR_DEFECTO: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }];

/**
 * Servidores STUN/TURN de respaldo, desde VITE_ICE_SERVERS (JSON). Si no hay, un STUN público.
 * Los de verdad llegan de GET /api/rtc/ice-servers (ver `getIceServers`).
 */
export function servidoresIce(valor = import.meta.env.VITE_ICE_SERVERS): RTCIceServer[] {
  if (!valor) return ICE_POR_DEFECTO;
  try {
    const lista = JSON.parse(valor) as RTCIceServer[];
    return Array.isArray(lista) && lista.length > 0 ? lista : ICE_POR_DEFECTO;
  } catch {
    return ICE_POR_DEFECTO;
  }
}

export function soportaWebRtc(): boolean {
  return typeof window !== 'undefined' && typeof window.RTCPeerConnection === 'function';
}

function ponerPistas(pc: RTCPeerConnection, local: MediaStream | null) {
  for (const t of pc.getTransceivers()) {
    const tipo = t.receiver.track?.kind;
    if (!tipo || t.currentDirection === 'stopped') continue;
    const pista = tipo === 'audio' ? local?.getAudioTracks()[0] : local?.getVideoTracks()[0];
    void t.sender.replaceTrack(pista ?? null).catch(() => undefined);
  }
}

export function useWebRtcMesh(
  conexion: RealtimeConnection | null,
  salaId: string | undefined,
  miSocketId: string | null,
  participantes: Participante[],
  local: MediaStream | null,
  /** Servidores de la API. `undefined` = todavía cargando; `null` = usar los de respaldo. */
  iceServers?: RTCIceServer[] | null
): UseWebRtcMeshResult {
  const [streams, setStreams] = useState<Record<string, MediaStream>>({});
  const [estados, setEstados] = useState<Record<string, EstadoPar>>({});
  const paresRef = useRef(new Map<string, Par>());
  const localRef = useRef<MediaStream | null>(local);
  localRef.current = local;
  const iceRef = useRef<RTCIceServer[] | null | undefined>(iceServers);
  iceRef.current = iceServers;
  const iceListo = iceServers !== undefined;
  /** socketId con el que ya se enviaron las ofertas de llegada. */
  const ofertasDeLlegadaRef = useRef<string | null>(null);

  const cerrar = useCallback((id: string) => {
    const par = paresRef.current.get(id);
    if (!par) return;
    par.pc.ontrack = null;
    par.pc.onicecandidate = null;
    par.pc.onconnectionstatechange = null;
    par.pc.close();
    paresRef.current.delete(id);
    setStreams(({ [id]: _s, ...resto }) => resto);
    setEstados(({ [id]: _e, ...resto }) => resto);
  }, []);

  const negociar = useCallback(
    async (id: string, reiniciarIce = false) => {
      const par = paresRef.current.get(id);
      if (!par || !conexion || !salaId) return;
      try {
        const oferta = await par.pc.createOffer(reiniciarIce ? { iceRestart: true } : undefined);
        await par.pc.setLocalDescription(oferta);
        const sdp = par.pc.localDescription?.sdp ?? oferta.sdp;
        if (!sdp || sdp.length > LARGO_MAXIMO_SDP) throw new Error('SDP inválido');
        conexion.emit('webrtc:oferta', { salaId, para: id, sdp });
      } catch {
        setEstados((prev) => ({ ...prev, [id]: 'fallo' }));
      }
    },
    [conexion, salaId]
  );

  const crearPar = useCallback(
    (id: string, inicia: boolean): Par | null => {
      if (!conexion || !salaId || !soportaWebRtc()) return null;
      const pc = new RTCPeerConnection({ iceServers: iceRef.current ?? servidoresIce() });
      const par: Par = { pc, inicia, pendientes: [], pistas: [] };
      paresRef.current.set(id, par);
      setEstados((prev) => ({ ...prev, [id]: 'conectando' }));

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          conexion.emit('webrtc:candidato', { salaId, para: id, candidato: e.candidate.toJSON() });
        }
      };
      pc.ontrack = (e) => {
        par.pistas = [...par.pistas.filter((t) => t.kind !== e.track.kind), e.track];
        setStreams((prev) => ({ ...prev, [id]: new MediaStream(par.pistas) }));
      };
      pc.onconnectionstatechange = () => {
        const s = pc.connectionState;
        const estado: EstadoPar =
          s === 'connected' ? 'conectado' : s === 'failed' ? 'fallo' : 'conectando';
        setEstados((prev) => ({ ...prev, [id]: estado }));
        if (s === 'failed' && par.inicia) void negociar(id, true);
      };
      return par;
    },
    [conexion, salaId, negociar]
  );

  // Abrir y cerrar conexiones según quién está en la sala.
  const idsRemotos = participantes
    .map((p) => p.socketId)
    .filter((id) => id && id !== miSocketId)
    .sort()
    .join('|');

  useEffect(() => {
    if (!conexion || !salaId || !miSocketId || !soportaWebRtc()) return;
    const remotos = new Set(idsRemotos ? idsRemotos.split('|') : []);
    for (const id of Array.from(paresRef.current.keys())) {
      if (!remotos.has(id)) cerrar(id);
    }
    // Solo quien acaba de entrar ofrece, y solo a los que ya estaban.
    // Con quien entra después se espera su oferta (llega por la señalización).
    if (ofertasDeLlegadaRef.current === miSocketId || !iceListo) return;
    // Al reconectar cambia el socketId: los demás ya cerraron la conexión vieja, así que se rehace.
    if (ofertasDeLlegadaRef.current !== null) {
      for (const id of Array.from(paresRef.current.keys())) cerrar(id);
    }
    ofertasDeLlegadaRef.current = miSocketId;
    for (const id of remotos) {
      if (paresRef.current.has(id)) continue;
      const par = crearPar(id, true);
      if (!par) continue;
      par.pc.addTransceiver('audio', { direction: 'sendrecv' });
      par.pc.addTransceiver('video', { direction: 'sendrecv' });
      ponerPistas(par.pc, localRef.current);
      void negociar(id);
    }
  }, [conexion, salaId, miSocketId, idsRemotos, iceListo, crearPar, negociar, cerrar]);

  // Señalización que llega del servidor.
  useEffect(() => {
    if (!conexion || !salaId || !soportaWebRtc()) return;

    const alRecibirOferta = async (d: { salaId: string; de: string; sdp: string }) => {
      if (d?.salaId !== salaId || !d.de || typeof d.sdp !== 'string' || !d.sdp) return;
      const par = paresRef.current.get(d.de) ?? crearPar(d.de, false);
      if (!par) return;
      try {
        await par.pc.setRemoteDescription({ type: 'offer', sdp: d.sdp });
        for (const t of par.pc.getTransceivers()) t.direction = 'sendrecv';
        ponerPistas(par.pc, localRef.current);
        for (const c of par.pendientes.splice(0)) await par.pc.addIceCandidate(c);
        const respuesta = await par.pc.createAnswer();
        await par.pc.setLocalDescription(respuesta);
        const sdp = par.pc.localDescription?.sdp ?? respuesta.sdp;
        if (!sdp || sdp.length > LARGO_MAXIMO_SDP) throw new Error('SDP inválido');
        conexion.emit('webrtc:respuesta', { salaId, para: d.de, sdp });
      } catch {
        setEstados((prev) => ({ ...prev, [d.de]: 'fallo' }));
      }
    };

    const alRecibirRespuesta = async (d: { salaId: string; de: string; sdp: string }) => {
      if (d?.salaId !== salaId || !d.de || typeof d.sdp !== 'string' || !d.sdp) return;
      const par = paresRef.current.get(d.de);
      if (!par) return;
      try {
        await par.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp });
        for (const c of par.pendientes.splice(0)) await par.pc.addIceCandidate(c);
      } catch {
        setEstados((prev) => ({ ...prev, [d.de]: 'fallo' }));
      }
    };

    const alRecibirCandidato = async (d: { salaId: string; de: string; candidato: RTCIceCandidateInit }) => {
      if (d?.salaId !== salaId || !d.de || !d.candidato) return;
      const par = paresRef.current.get(d.de);
      if (!par) return;
      if (!par.pc.remoteDescription) {
        par.pendientes.push(d.candidato);
        return;
      }
      try {
        await par.pc.addIceCandidate(d.candidato);
      } catch {
        // Un candidato malo no tumba la conexión; los demás siguen.
      }
    };

    conexion.on('webrtc:oferta', alRecibirOferta);
    conexion.on('webrtc:respuesta', alRecibirRespuesta);
    conexion.on('webrtc:candidato', alRecibirCandidato);
    return () => {
      conexion.off('webrtc:oferta', alRecibirOferta);
      conexion.off('webrtc:respuesta', alRecibirRespuesta);
      conexion.off('webrtc:candidato', alRecibirCandidato);
    };
  }, [conexion, salaId, crearPar]);

  // Si cambia la cámara o el micrófono propios (p. ej. se dio el permiso tarde).
  useEffect(() => {
    for (const par of paresRef.current.values()) ponerPistas(par.pc, local);
  }, [local]);

  // Al salir de la sala o cambiar de conexión se cierra todo.
  useEffect(() => {
    const pares = paresRef.current;
    return () => {
      for (const id of Array.from(pares.keys())) {
        const par = pares.get(id);
        par?.pc.close();
        pares.delete(id);
      }
      ofertasDeLlegadaRef.current = null;
      setStreams({});
      setEstados({});
    };
  }, [conexion, salaId]);

  return { streams, estados };
}
