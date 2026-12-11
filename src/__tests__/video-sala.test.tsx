import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setRealtimeFactoryForTests } from '../services/realtime';
import { servidoresIce } from '../hooks/useWebRtcMesh';
import { MockRealtimeConnection } from '../services/realtimeMock';
import { jsonResponse, participante, renderConTiempoReal, salaDeAna, stubApiSalas } from './helpers/salaEnVivo';
import type { Participante } from '../services/realtime';

/* ---------- Cámara, micrófono y WebRTC falsos (jsdom no los tiene) ---------- */

class PistaFalsa {
  enabled = true;
  onended: (() => void) | null = null;
  readyState: 'live' | 'ended' = 'live';
  constructor(public kind: 'audio' | 'video') {}
  stop() {
    this.readyState = 'ended';
  }
}

class StreamFalso {
  constructor(private pistas: PistaFalsa[] = []) {}
  getTracks() {
    return this.pistas;
  }
  getAudioTracks() {
    return this.pistas.filter((p) => p.kind === 'audio');
  }
  getVideoTracks() {
    return this.pistas.filter((p) => p.kind === 'video');
  }
}

const conexionesRtc: PcFalsa[] = [];

class PcFalsa {
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  connectionState = 'new';
  onicecandidate: ((e: { candidate: unknown }) => void) | null = null;
  ontrack: ((e: { track: PistaFalsa }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  cerrada = false;
  transceivers: { direction: string; currentDirection: string | null; receiver: { track: PistaFalsa }; sender: { replaceTrack: (t: unknown) => Promise<void> } }[] = [];
  constructor(public config: RTCConfiguration) {
    conexionesRtc.push(this);
  }
  addTransceiver(kind: 'audio' | 'video') {
    this.transceivers.push({
      direction: 'sendrecv',
      currentDirection: null,
      receiver: { track: new PistaFalsa(kind) },
      sender: { replaceTrack: vi.fn().mockResolvedValue(undefined) },
    });
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer() {
    return { type: 'offer', sdp: 'oferta-falsa' } as RTCSessionDescriptionInit;
  }
  async createAnswer() {
    return { type: 'answer', sdp: 'respuesta-falsa' } as RTCSessionDescriptionInit;
  }
  async setLocalDescription(d: RTCSessionDescriptionInit) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = d;
    if (d.type === 'offer' && this.transceivers.length === 0) {
      this.addTransceiver('audio');
      this.addTransceiver('video');
    }
  }
  addIceCandidate = vi.fn().mockResolvedValue(undefined);
  close() {
    this.cerrada = true;
  }
}

let pistasEntregadas: PistaFalsa[] = [];

function permitirCamara() {
  pistasEntregadas = [new PistaFalsa('audio'), new PistaFalsa('video')];
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(new StreamFalso(pistasEntregadas)) },
  });
}

function negarCamara() {
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' })),
    },
  });
}

/** Conexión falsa donde estas personas ya estaban en la sala antes de que Ana entre. */
function conexionConGente(...gente: Participante[]) {
  const conexion = new MockRealtimeConnection({ uid: 'u-ana', username: 'ana' }, { anfitrionUid: 'u-ana' });
  conexion.participantes.set('ABCD1234', gente);
  return conexion;
}

/** La API también responde GET /api/rtc/ice-servers con estos servidores. */
function stubIceApi(iceServers: RTCIceServer[]) {
  const fetchMock = stubApiSalas([salaDeAna]);
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input).endsWith('/api/rtc/ice-servers') ? jsonResponse({ iceServers }) : base(input, init)
  );
  return fetchMock;
}

describe('Sprint 4 · Video y audio en la sala (US-09, US-12)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCKS', 'false');
    stubApiSalas([salaDeAna]);
    conexionesRtc.length = 0;
    vi.stubGlobal('MediaStream', StreamFalso);
    vi.stubGlobal('RTCPeerConnection', PcFalsa);
    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    setRealtimeFactoryForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('con permiso muestra tu video y avisa a la sala que tienes micrófono y cámara', async () => {
    permitirCamara();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');

    expect(await screen.findByLabelText(/^Tu video/)).toBeInTheDocument();
    await waitFor(() =>
      expect(conexion.solicitudes).toContainEqual({
        event: 'presencia:estado',
        data: { salaId: 'ABCD1234', microfono: true, camara: true, pantalla: false },
      })
    );
    expect(screen.getByRole('button', { name: 'Micrófono' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Cámara' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('apagar el micrófono y la cámara se ve en tu cuadro y se avisa a los demás', async () => {
    permitirCamara();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);

    fireEvent.click(screen.getByRole('button', { name: 'Micrófono' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cámara' }));

    expect(screen.getByRole('button', { name: 'Micrófono apagado' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Cámara apagada' })).toHaveAttribute('aria-pressed', 'false');
    expect(pistasEntregadas.every((p) => p.enabled === false)).toBe(true);
    const tuCuadro = screen.getByLabelText('Tu cuadro en la sala');
    expect(within(tuCuadro).getByLabelText('Micrófono apagado')).toBeInTheDocument();
    expect(within(tuCuadro).getByLabelText('Cámara apagada')).toBeInTheDocument();
    await waitFor(() =>
      expect(conexion.solicitudes).toContainEqual({
        event: 'presencia:estado',
        data: { salaId: 'ABCD1234', microfono: false, camara: false, pantalla: false },
      })
    );
  });

  it('apagar la cámara la suelta del todo y al prenderla se pide otra vez', async () => {
    permitirCamara();
    renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);
    const videoInicial = pistasEntregadas.find((p) => p.kind === 'video')!;
    const audio = pistasEntregadas.find((p) => p.kind === 'audio')!;

    fireEvent.click(screen.getByRole('button', { name: 'Cámara' }));
    expect(videoInicial.readyState).toBe('ended');
    expect(audio.readyState).toBe('live');

    const videoNuevo = new PistaFalsa('video');
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce(
      new StreamFalso([videoNuevo]) as unknown as MediaStream
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cámara apagada' }));

    expect(await screen.findByRole('button', { name: 'Cámara' })).toHaveAttribute('aria-pressed', 'true');
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenLastCalledWith({ video: expect.any(Object) });
    expect(videoNuevo.readyState).toBe('live');
    expect(audio.readyState).toBe('live');
  });

  it('si niegas el permiso explica cómo habilitarlo y puedes seguir usando el chat', async () => {
    negarCamara();
    renderConTiempoReal('/salas/ABCD1234');

    const aviso = await screen.findByTestId('aviso-media');
    expect(aviso).toHaveTextContent('No tenemos permiso para usar tu cámara y micrófono.');
    expect(aviso).toHaveTextContent('En Cámara y Micrófono elige «Permitir».');
    expect(within(aviso).getByRole('button', { name: 'Intentar de nuevo' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Escribe un mensaje/)).toBeEnabled();
    // Aunque no haya permiso, se puede silenciar a los demás.
    expect(screen.getByRole('button', { name: 'Silenciar a los demás' })).toBeInTheDocument();
  });

  it('«Intentar de nuevo» vuelve a pedir el permiso', async () => {
    negarCamara();
    renderConTiempoReal('/salas/ABCD1234');
    const aviso = await screen.findByTestId('aviso-media');

    permitirCamara();
    fireEvent.click(within(aviso).getByRole('button', { name: 'Intentar de nuevo' }));

    expect(await screen.findByLabelText(/^Tu video/)).toBeInTheDocument();
    expect(screen.queryByTestId('aviso-media')).not.toBeInTheDocument();
  });

  it('al entrar le manda la oferta a quien ya estaba, con el SDP como texto y los ICE de la API', async () => {
    const fetchMock = stubIceApi([{ urls: ['stun:stun.api.co:3478'] }]);
    permitirCamara();
    const conexion = conexionConGente(participante('u-luis', 'luis'));
    renderConTiempoReal('/salas/ABCD1234', { conexion });
    await screen.findByLabelText(/^Tu video/);

    await waitFor(() =>
      expect(conexion.emitidos).toContainEqual({
        event: 'webrtc:oferta',
        data: { salaId: 'ABCD1234', para: 'sock-u-luis', sdp: 'oferta-falsa' },
      })
    );
    expect(conexionesRtc).toHaveLength(1);
    expect(conexionesRtc[0].config.iceServers).toEqual([{ urls: ['stun:stun.api.co:3478'] }]);
    const pedidoIce = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/api/rtc/ice-servers'));
    expect(new Headers(pedidoIce?.[1]?.headers).get('Authorization')).toMatch(/^Bearer/);

    // Llega la respuesta (texto) y luego un candidato de luis.
    await act(async () => {
      conexion.emitirDesdeServidor('webrtc:respuesta', { salaId: 'ABCD1234', de: 'sock-u-luis', sdp: 'r' });
      conexion.emitirDesdeServidor('webrtc:candidato', {
        salaId: 'ABCD1234',
        de: 'sock-u-luis',
        candidato: { candidate: 'c1' },
      });
    });
    expect(conexionesRtc[0].remoteDescription).toEqual({ type: 'answer', sdp: 'r' });
    await waitFor(() => expect(conexionesRtc[0].addIceCandidate).toHaveBeenCalledWith({ candidate: 'c1' }));
  });

  it('si la API de ICE falla usa los de VITE_ICE_SERVERS', async () => {
    vi.stubEnv('VITE_ICE_SERVERS', JSON.stringify([{ urls: 'stun:stun.ejemplo.co:3478' }]));
    permitirCamara();
    const conexion = conexionConGente(participante('u-luis', 'luis'));
    renderConTiempoReal('/salas/ABCD1234', { conexion });

    await waitFor(() => expect(conexionesRtc).toHaveLength(1));
    expect(conexionesRtc[0].config.iceServers).toEqual([{ urls: 'stun:stun.ejemplo.co:3478' }]);
  });

  it('con quien entra después no ofrece: espera su oferta, responde y muestra su video', async () => {
    permitirCamara();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);

    const beto = { ...participante('u-beto', 'beto'), socketId: 'sock-a-beto', camara: true, microfono: true };
    act(() => {
      conexion.emitirDesdeServidor('sala:participantes', {
        salaId: 'ABCD1234',
        participantes: [participante('u-ana', 'ana'), beto],
      });
    });
    // No inicia: espera la oferta de beto.
    await new Promise((r) => setTimeout(r, 20));
    expect(conexion.emitidos.filter((e) => e.event === 'webrtc:oferta')).toHaveLength(0);

    await act(async () => {
      conexion.emitirDesdeServidor('webrtc:oferta', { salaId: 'ABCD1234', de: 'sock-a-beto', sdp: 'o' });
    });
    await waitFor(() =>
      expect(conexion.emitidos).toContainEqual({
        event: 'webrtc:respuesta',
        data: { salaId: 'ABCD1234', para: 'sock-a-beto', sdp: 'respuesta-falsa' },
      })
    );

    expect(conexionesRtc[0].remoteDescription).toEqual({ type: 'offer', sdp: 'o' });
    act(() => {
      conexionesRtc[0].ontrack?.({ track: new PistaFalsa('video') });
    });
    const videoBeto = (await screen.findByLabelText('Video de @beto, micrófono encendido')) as HTMLVideoElement;
    expect(videoBeto.muted).toBe(false);

    // S4-C09: se puede silenciar el audio de los demás.
    const silenciar = screen.getByRole('button', { name: 'Silenciar a los demás' });
    expect(silenciar).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(silenciar);
    expect(silenciar).toHaveAttribute('aria-pressed', 'true');
    expect(videoBeto.muted).toBe(true);
    fireEvent.click(silenciar);
    expect(videoBeto.muted).toBe(false);
  });

  it('cuando alguien apaga la cámara se ve en su cuadro sin recargar', async () => {
    permitirCamara();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);
    const luis = { ...participante('u-luis', 'luis'), microfono: true, camara: true };
    act(() => {
      conexion.emitirDesdeServidor('sala:participantes', {
        salaId: 'ABCD1234',
        participantes: [participante('u-ana', 'ana'), luis],
      });
    });
    const cuadro = await screen.findByLabelText('@luis');
    expect(within(cuadro).queryByLabelText('Cámara apagada')).not.toBeInTheDocument();

    act(() => {
      conexion.emitirDesdeServidor('presencia:actualizada', {
        salaId: 'ABCD1234',
        socketId: luis.socketId,
        uid: luis.uid,
        microfono: false,
        camara: false,
      });
    });
    await waitFor(() => expect(within(cuadro).getByLabelText('Cámara apagada')).toBeInTheDocument());
    expect(within(cuadro).getByLabelText('Micrófono apagado')).toBeInTheDocument();
  });

  it('al salir de la sala se apagan tu cámara y micrófono y se cierran las conexiones', async () => {
    permitirCamara();
    renderConTiempoReal('/salas/ABCD1234', { conexion: conexionConGente(participante('u-luis', 'luis')) });
    await screen.findByLabelText(/^Tu video/);
    await waitFor(() => expect(conexionesRtc).toHaveLength(1));

    fireEvent.click(screen.getByRole('link', { name: /Salir de la sala/ }));

    await waitFor(() => expect(pistasEntregadas.every((p) => p.readyState === 'ended')).toBe(true));
    await waitFor(() => expect(conexionesRtc[0].cerrada).toBe(true));
  });

  it('si luis sale de la sala se cierra su conexión', async () => {
    permitirCamara();
    const conexion = conexionConGente(participante('u-luis', 'luis'));
    renderConTiempoReal('/salas/ABCD1234', { conexion });
    await waitFor(() => expect(conexionesRtc).toHaveLength(1));

    act(() => {
      conexion.emitirDesdeServidor('sala:participante-salio', {
        salaId: 'ABCD1234',
        socketId: 'sock-u-luis',
        uid: 'u-luis',
        username: 'luis',
      });
    });
    await waitFor(() => expect(conexionesRtc[0].cerrada).toBe(true));
  });

  it('sin VITE_ICE_SERVERS o con un valor dañado usa un STUN público', () => {
    expect(servidoresIce(undefined)).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
    expect(servidoresIce('{no es json')).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
  });
});

/* ---------- Sprint 5 · Compartir pantalla y estados (US-13, US-14) ---------- */

let pistaPantalla: PistaFalsa;

/** Cámara permitida y, además, el navegador deja compartir pantalla con lo que responda `pantalla`. */
function permitirCamaraYPantalla(pantalla?: () => Promise<unknown>) {
  pistasEntregadas = [new PistaFalsa('audio'), new PistaFalsa('video')];
  pistaPantalla = new PistaFalsa('video');
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: {
      getUserMedia: vi.fn().mockResolvedValue(new StreamFalso(pistasEntregadas)),
      getDisplayMedia: vi.fn(pantalla ?? (async () => new StreamFalso([pistaPantalla]))),
    },
  });
}

const errorDe = (name: string, message = '') => Object.assign(new Error(message), { name });

describe('Sprint 5 · Compartir pantalla y estados para todos (US-13, US-14)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCKS', 'false');
    stubApiSalas([salaDeAna]);
    conexionesRtc.length = 0;
    vi.stubGlobal('MediaStream', StreamFalso);
    vi.stubGlobal('RTCPeerConnection', PcFalsa);
    HTMLMediaElement.prototype.play = vi.fn().mockResolvedValue(undefined);
  });

  afterEach(() => {
    setRealtimeFactoryForTests(null);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('compartir pantalla reemplaza tu cámara por la pantalla para todos y avisa «Estás presentando»', async () => {
    permitirCamaraYPantalla();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234', {
      conexion: conexionConGente(participante('u-luis', 'luis')),
    });
    await screen.findByLabelText(/^Tu video/);
    await waitFor(() => expect(conexionesRtc).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));

    expect(await screen.findByText('Estás presentando.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dejar de presentar', pressed: true })).toBeInTheDocument();
    const video = conexionesRtc[0].transceivers.find((t) => t.receiver.track.kind === 'video')!;
    await waitFor(() => expect(video.sender.replaceTrack).toHaveBeenLastCalledWith(pistaPantalla));
    await waitFor(() =>
      expect(conexion.solicitudes).toContainEqual({
        event: 'presencia:estado',
        data: { salaId: 'ABCD1234', microfono: true, camara: true, pantalla: true },
      })
    );
    expect(conexionesRtc[0].cerrada).toBe(false);
  });

  it('al detenerla desde el navegador vuelve la cámara para todos', async () => {
    permitirCamaraYPantalla();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234', {
      conexion: conexionConGente(participante('u-luis', 'luis')),
    });
    await screen.findByLabelText(/^Tu video/);
    await waitFor(() => expect(conexionesRtc).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));
    await screen.findByText('Estás presentando.');

    act(() => pistaPantalla.onended?.());

    await waitFor(() => expect(screen.queryByText('Estás presentando.')).not.toBeInTheDocument());
    const camara = pistasEntregadas.find((p) => p.kind === 'video')!;
    const video = conexionesRtc[0].transceivers.find((t) => t.receiver.track.kind === 'video')!;
    await waitFor(() => expect(video.sender.replaceTrack).toHaveBeenLastCalledWith(camara));
    await waitFor(() =>
      expect(conexion.solicitudes.filter((s) => s.event === 'presencia:estado').at(-1)?.data).toEqual({
        salaId: 'ABCD1234',
        microfono: true,
        camara: true,
        pantalla: false,
      })
    );
  });

  it('«Dejar de presentar» detiene la pantalla', async () => {
    permitirCamaraYPantalla();
    renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);
    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));
    await screen.findByText('Estás presentando.');

    fireEvent.click(screen.getAllByRole('button', { name: 'Dejar de presentar' })[0]);

    await waitFor(() => expect(pistaPantalla.readyState).toBe('ended'));
    expect(screen.getByRole('button', { name: 'Compartir pantalla' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('si cancelas la ventana del navegador no cambia nada en la sala', async () => {
    permitirCamaraYPantalla(async () => {
      throw errorDe('NotAllowedError', 'Permission denied');
    });
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);

    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Compartir pantalla' })).toBeEnabled());
    expect(screen.queryByTestId('aviso-pantalla')).not.toBeInTheDocument();
    expect(screen.queryByText('Estás presentando.')).not.toBeInTheDocument();
    expect(conexion.solicitudes.some((s) => (s.data as { pantalla?: boolean })?.pantalla === true)).toBe(false);
  });

  it('si el sistema no da permiso explica qué hacer y la llamada sigue', async () => {
    permitirCamaraYPantalla(async () => {
      throw errorDe('NotAllowedError', 'Permission denied by system');
    });
    renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);

    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));

    const aviso = await screen.findByRole('alert');
    expect(aviso).toHaveTextContent('No pudimos compartir tu pantalla.');
    fireEvent.click(within(aviso).getByRole('button', { name: 'Entendido' }));
    expect(screen.queryByTestId('aviso-pantalla')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Tu video/)).toBeInTheDocument();
  });

  it('si el navegador no permite compartir pantalla (celular), el botón está deshabilitado y lo explica', async () => {
    permitirCamara();
    renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);

    const boton = screen.getByRole('button', { name: 'Compartir pantalla' });
    expect(boton).toBeDisabled();
    expect(boton).toHaveAccessibleDescription(/no permite compartir la pantalla/);
  });

  it('cuando otra persona presenta se ve su pantalla en grande, se anuncia y luego vuelve todo', async () => {
    permitirCamara();
    const { conexion } = renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);
    const luis = { ...participante('u-luis', 'luis'), microfono: true, camara: true };
    act(() => {
      conexion.emitirDesdeServidor('sala:participantes', {
        salaId: 'ABCD1234',
        participantes: [participante('u-ana', 'ana'), luis],
      });
    });
    await screen.findByLabelText('@luis');

    act(() => {
      conexion.emitirDesdeServidor('presencia:actualizada', {
        salaId: 'ABCD1234',
        socketId: luis.socketId,
        uid: luis.uid,
        microfono: true,
        camara: true,
        pantalla: true,
      });
    });

    expect(await screen.findByText('@luis está presentando.')).toBeInTheDocument();
    const cuadros = within(screen.getByRole('list', { name: 'Participantes de la sala' })).getAllByRole('listitem');
    expect(cuadros[0]).toHaveAccessibleName('@luis');
    expect(cuadros[0]).toHaveClass('col-span-full');
    expect(within(cuadros[0]).getByText('Presentando')).toBeInTheDocument();
    expect(document.body).toHaveTextContent('@luis está presentando');

    act(() => {
      conexion.emitirDesdeServidor('presencia:actualizada', {
        salaId: 'ABCD1234',
        socketId: luis.socketId,
        uid: luis.uid,
        microfono: true,
        camara: true,
        pantalla: false,
      });
    });
    await waitFor(() => expect(screen.queryByText('@luis está presentando.')).not.toBeInTheDocument());
    expect(document.body).toHaveTextContent('@luis dejó de presentar');
  });

  it('quien entra tarde ve desde el primer momento quién presenta y quién tiene el micrófono apagado', async () => {
    permitirCamara();
    const beto = { ...participante('u-beto', 'beto'), microfono: false, camara: true, pantalla: true };
    renderConTiempoReal('/salas/ABCD1234', { conexion: conexionConGente(beto) });

    expect(await screen.findByText('@beto está presentando.')).toBeInTheDocument();
    const cuadro = screen.getByLabelText('@beto');
    expect(within(cuadro).getByLabelText('Micrófono apagado')).toBeInTheDocument();
    expect(within(cuadro).getByText('Presentando')).toBeInTheDocument();
  });

  it('salir mientras presentas pide confirmar y luego apaga todo', async () => {
    permitirCamaraYPantalla();
    renderConTiempoReal('/salas/ABCD1234');
    await screen.findByLabelText(/^Tu video/);
    fireEvent.click(screen.getByRole('button', { name: 'Compartir pantalla' }));
    await screen.findByText('Estás presentando.');

    fireEvent.click(screen.getByRole('link', { name: /Salir de la sala/ }));
    const dialogo = await screen.findByRole('alertdialog', { name: '¿Salir de la sala?' });
    fireEvent.click(within(dialogo).getByRole('button', { name: 'Seguir en la sala' }));
    expect(screen.getByText('Estás presentando.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: /Salir de la sala/ }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Salir' }));

    await waitFor(() => expect(pistaPantalla.readyState).toBe('ended'));
    await waitFor(() => expect(pistasEntregadas.every((p) => p.readyState === 'ended')).toBe(true));
  });
});
