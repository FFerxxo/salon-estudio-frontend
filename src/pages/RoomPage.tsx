import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Loader2, Monitor, RotateCcw, WifiOff } from 'lucide-react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useRoomTopbarTitle } from '../components/Layout';
import { AppDialog } from '../components/AppDialog';
import { MediaControls } from '../components/MediaControls';
import { MemberGrid } from '../components/MemberGrid';
import { RoomChat } from '../components/RoomChat';
import { DeleteRoomDialog, RenameRoomDialog } from '../components/RoomDialogs';
import { RoomBar } from '../components/RoomPopovers';
import { StatusBanner } from '../components/StatusBanner';
import { ROOM_BACKGROUNDS, type AmbienteId } from '../content/ambientes';
import { useAuth } from '../context/AuthContext';
import { useRooms } from '../context/RoomsContext';
import { useTheme, type ThemeMode } from '../context/ThemeContext';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useLocalMedia } from '../hooks/useLocalMedia';
import { useRoomRealtime, type UseRoomRealtimeResult } from '../hooks/useRoomRealtime';
import { useScreenShare } from '../hooks/useScreenShare';
import { useWebRtcMesh } from '../hooks/useWebRtcMesh';
import { getIceServers, getRoomById, RoomsApiError, type Room } from '../services/roomsApi';
import { copyText, resolveAuthToken } from '../utils/roomHelpers';
import {
  getErrorAlertClasses,
  getPrimaryCtaClasses,
  getSecondaryBtnClasses,
  getSolidSurfaceClasses,
} from '../utils/themeStyles';

interface RoomLocationState {
  room?: Room;
  justCreated?: boolean;
}

function esPantallaGrande(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(min-width: 1024px)').matches;
  }
  return window.innerWidth >= 1024;
}

function getRoomScrimStyle(ambiente: AmbienteId, isDark: boolean): string {
  if (ambiente === 'green') {
    return isDark
      ? 'linear-gradient(180deg, rgba(6, 16, 12, 0.72) 0%, rgba(6, 16, 12, 0.52) 50%, rgba(6, 16, 12, 0.78) 100%)'
      : 'linear-gradient(180deg, rgba(8, 24, 18, 0.64) 0%, rgba(10, 26, 20, 0.48) 50%, rgba(8, 22, 16, 0.7) 100%)';
  }
  if (ambiente === 'blue') {
    return isDark
      ? 'linear-gradient(180deg, rgba(7, 15, 30, 0.72) 0%, rgba(7, 15, 30, 0.52) 50%, rgba(7, 15, 30, 0.78) 100%)'
      : 'linear-gradient(180deg, rgba(8, 20, 38, 0.64) 0%, rgba(10, 24, 46, 0.46) 50%, rgba(8, 18, 34, 0.7) 100%)';
  }
  return isDark
    ? 'linear-gradient(180deg, #0b1220 0%, #111c30 55%, #0f172a 100%)'
    : 'linear-gradient(180deg, #f1f5f9 0%, #e2e8f0 100%)';
}

function RoomSkeleton({ theme }: { theme: ThemeMode }) {
  const isDark = theme === 'dark';
  const blockBg = isDark ? 'bg-slate-700/60' : 'bg-slate-200';

  return (
    <section
      aria-busy="true"
      aria-labelledby="room-loading-heading"
      className={`max-w-4xl mx-auto rounded-[20px] p-6 sm:p-8 space-y-5 ${getSolidSurfaceClasses(
        theme
      )}`}
    >
      <h1 id="room-loading-heading" className="sr-only">
        Sala
      </h1>
      <div role="status" aria-live="polite" className="space-y-4">
        <span className="sr-only">Cargando sala</span>
        <div
          aria-hidden="true"
          className={`h-16 w-full rounded-2xl animate-pulse motion-reduce:animate-none ${blockBg}`}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5" aria-hidden="true">
          {[1, 2, 3, 4].map((slot) => (
            <div
              key={slot}
              className={`aspect-[16/10] w-full rounded-2xl animate-pulse motion-reduce:animate-none ${blockBg}`}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

/** Aviso del estado de la conexión en vivo: conectando, reconectando o error con «Reintentar». */
function ConnectionStatus({
  realtime,
  theme,
}: {
  realtime: UseRoomRealtimeResult;
  theme: ThemeMode;
}) {
  const { estado, errorConexion, reintentarConexion } = realtime;

  if (estado === 'error' && errorConexion) {
    return (
      <div
        role="alert"
        className={`rounded-xl p-3 text-sm font-semibold flex flex-wrap items-center justify-between gap-3 ${getErrorAlertClasses(
          theme
        )}`}
      >
        <span className="inline-flex items-center gap-2">
          <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
          <span className="text-pretty">{errorConexion.mensaje}</span>
        </span>
        <button
          type="button"
          onClick={reintentarConexion}
          className={getSecondaryBtnClasses(theme)}
        >
          <RotateCcw className="size-4 shrink-0" aria-hidden="true" />
          <span>Reintentar</span>
        </button>
      </div>
    );
  }

  if (estado === 'reconectando') {
    return (
      <div
        role="status"
        className="rounded-xl px-3 py-2 text-sm font-semibold inline-flex items-center gap-2 self-start bg-[#451a03]/90 text-[#fde68a] border border-[#fbbf24]/60"
      >
        <WifiOff className="size-4 shrink-0" aria-hidden="true" />
        <span>Se perdió la conexión. Reconectando…</span>
      </div>
    );
  }

  if (estado === 'conectando') {
    return (
      <div
        role="status"
        className="rounded-xl px-3 py-2 text-sm font-semibold inline-flex items-center gap-2 self-start bg-[#0b1220]/85 text-[#e2e8f0] border border-white/20"
      >
        <Loader2 className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        <span>Conectando a la sala…</span>
      </div>
    );
  }

  if (estado === 'sin-servidor') {
    return (
      <p
        role="status"
        className="rounded-xl px-3 py-2 text-sm font-medium self-start bg-[#0b1220]/85 text-[#e2e8f0] border border-white/20"
      >
        La sala en vivo no está disponible en este momento.
      </p>
    );
  }

  return null;
}

/** Escenario de la sala colaborativa con fondo por ambiente, barra de audio y cuadrícula 2×2. */
export function RoomPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const locationState = (location.state as RoomLocationState | null) ?? null;

  const navigate = useNavigate();
  const { user, idToken, logout } = useAuth();
  const { updateRoom, removeRoom } = useRooms();
  const setRoomTopbarTitle = useRoomTopbarTitle();
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const stateRoom =
    locationState?.room && locationState.room.id === id ? locationState.room : null;

  const [fetchedRoom, setFetchedRoom] = useState<Room | null>(null);
  const [roomPatch, setRoomPatch] = useState<{ id: string; nombre: string } | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [loading, setLoading] = useState(!stateRoom);
  const [errorKind, setErrorKind] = useState<'none' | 'not-found' | 'generic'>('none');
  const [reloadCount, setReloadCount] = useState(0);
  const [bannerDismissedForId, setBannerDismissedForId] = useState<string | null>(null);
  const [participantsOpen, setParticipantsOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<'participantes' | 'chat'>('participantes');
  const [esDesktop, setEsDesktop] = useState<boolean>(esPantallaGrande);
  const [noLeidos, setNoLeidos] = useState(0);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const copyTimerRef = useRef<number | null>(null);
  const announceTimerRef = useRef<number | null>(null);
  const vistosRef = useRef<Set<string>>(new Set());
  const historialInicializadoRef = useRef(false);
  const hostDeletingRef = useRef(false);

  const baseRoom = stateRoom ?? (fetchedRoom && fetchedRoom.id === id ? fetchedRoom : null);
  const room = baseRoom
    ? roomPatch && roomPatch.id === baseRoom.id
      ? { ...baseRoom, nombre: roomPatch.nombre }
      : baseRoom
    : null;
  const isHost = Boolean(
    room && ((user?.uid && room.anfitrionUid === user.uid) || locationState?.justCreated)
  );

  // Se conecta al tiempo real cuando la API confirmó que la sala existe (SDECG6-50).
  const realtime = useRoomRealtime(room?.id, user?.uid, Boolean(room));
  const codigoErrorConexion = realtime.errorConexion?.codigo;

  // Servidores STUN/TURN para el video (TS-03). Mientras cargan es `undefined`.
  const [iceServers, setIceServers] = useState<RTCIceServer[] | null | undefined>(undefined);
  const salaConIce = room?.id;
  useEffect(() => {
    if (!salaConIce) return;
    let activo = true;
    void (async () => {
      const token = await resolveAuthToken(idToken).catch(() => '');
      const lista = await getIceServers(token);
      if (activo) setIceServers(lista);
    })();
    return () => {
      activo = false;
    };
  }, [salaConIce, idToken]);

  // Silenciar el audio de los demás (S4-C09), por ejemplo para usar un lector de pantalla.
  const [silenciarDemas, setSilenciarDemas] = useState(false);

  // Cámara y micrófono (US-12): se piden al entrar y se apagan al salir.
  const media = useLocalMedia(Boolean(room) && realtime.estado !== 'sin-servidor');
  // Compartir pantalla (US-14): la pista de la pantalla reemplaza a la de la cámara en cada
  // conexión con replaceTrack, así que la llamada no se corta. Al detenerla vuelve la cámara.
  const pantalla = useScreenShare();
  const envio = useMemo(() => {
    if (!pantalla.pista) return media.stream;
    return new MediaStream([...(media.stream?.getAudioTracks() ?? []), pantalla.pista]);
  }, [media.stream, pantalla.pista]);
  const video = useWebRtcMesh(
    realtime.conexion,
    room?.id,
    realtime.miSocketId,
    realtime.participantes,
    envio,
    iceServers
  );
  const { cambiarPresencia } = realtime;
  const mediaLista = media.estado !== 'inactivo' && media.estado !== 'pidiendo';
  useEffect(() => {
    if (!mediaLista && !pantalla.compartiendo) return;
    cambiarPresencia({
      microfono: mediaLista && media.microfono,
      camara: mediaLista && media.camara,
      pantalla: pantalla.compartiendo,
    });
  }, [mediaLista, media.microfono, media.camara, pantalla.compartiendo, realtime.miSocketId, cambiarPresencia]);
  const salirDeLaSala = useCallback(() => {
    pantalla.detener();
    media.detener();
    realtime.salir();
  }, [pantalla, media, realtime]);
  const [confirmarSalida, setConfirmarSalida] = useState(false);
  const presentador = realtime.participantes.find(
    (p) => p.pantalla && p.socketId !== realtime.miSocketId && p.uid !== user?.uid
  );
  const chatVisible = esDesktop || mobileTab === 'chat';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const actualizar = () => setEsDesktop(esPantallaGrande());
    actualizar();
    window.addEventListener('resize', actualizar);
    const media =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1024px)')
        : null;
    media?.addEventListener?.('change', actualizar);
    return () => {
      window.removeEventListener('resize', actualizar);
      media?.removeEventListener?.('change', actualizar);
    };
  }, []);

  useEffect(() => {
    vistosRef.current = new Set();
    historialInicializadoRef.current = false;
    hostDeletingRef.current = false;
    setNoLeidos(0);
    setRenameOpen(false);
    setDeleteOpen(false);
  }, [id]);

  useEffect(() => {
    if (chatVisible) {
      for (const m of realtime.mensajes) {
        vistosRef.current.add(m.id);
      }
      if (realtime.historial === 'listo') {
        historialInicializadoRef.current = true;
      }
      setNoLeidos(0);
      return;
    }

    if (!historialInicializadoRef.current) {
      if (realtime.historial === 'listo') {
        for (const m of realtime.mensajes) {
          vistosRef.current.add(m.id);
        }
        historialInicializadoRef.current = true;
      }
      return;
    }

    let nuevos = 0;
    for (const m of realtime.mensajes) {
      if (vistosRef.current.has(m.id)) continue;
      vistosRef.current.add(m.id);
      if (m.autorUid !== user?.uid) {
        nuevos += 1;
      }
    }
    if (nuevos > 0) {
      setNoLeidos((prev) => prev + nuevos);
    }
  }, [chatVisible, realtime.mensajes, realtime.historial, user?.uid]);

  useEffect(() => {
    if (codigoErrorConexion === 'NO_AUTENTICADO' || codigoErrorConexion === 'SESION_INVALIDA') {
      // Se cierra la sesión: si solo se navegara a /ingresar, la sesión seguiría iniciada y
      // /ingresar devolvería a la sala en un bucle. ProtectedRoute lleva a Ingresar con `from`.
      // Si cerrar sesión falla, se queda el aviso de error con «Reintentar» (sin bucle).
      logout().catch(() => {});
    } else if (codigoErrorConexion === 'PERFIL_INCOMPLETO') {
      navigate('/registro/google-username', { replace: true });
    }
  }, [codigoErrorConexion, navigate, logout]);

  useDocumentTitle(room ? room.nombre : id ? `Sala ${id}` : 'Sala');

  const currentPathname = location.pathname;
  const showRoomContent =
    !loading && errorKind === 'none' && Boolean(room) && !realtime.salaNoEncontrada;

  useLayoutEffect(() => {
    if (!showRoomContent || !room) {
      setRoomTopbarTitle(currentPathname, null);
      return;
    }
    setRoomTopbarTitle(currentPathname, isHost ? 'Mi salón' : room.nombre);
    return () => {
      setRoomTopbarTitle(currentPathname, null);
    };
  }, [showRoomContent, room, isHost, currentPathname, setRoomTopbarTitle]);

  const baseRoomRef = useRef(baseRoom);
  baseRoomRef.current = baseRoom;

  useEffect(() => {
    const actualizada = realtime.salaActualizada;
    if (!actualizada || actualizada.salaId !== id) return;
    setRoomPatch((prev) =>
      prev?.id === actualizada.salaId && prev.nombre === actualizada.nombre
        ? prev
        : { id: actualizada.salaId, nombre: actualizada.nombre }
    );
    if (isHost && baseRoomRef.current && baseRoomRef.current.id === actualizada.salaId) {
      updateRoom({ ...baseRoomRef.current, nombre: actualizada.nombre });
    }
    if (!isHost) {
      setLiveAnnouncement(`El anfitrión cambió el nombre de la sala a ${actualizada.nombre}`);
    }
  }, [realtime.salaActualizada, id, isHost, updateRoom]);

  useEffect(() => {
    if (!realtime.salaEliminada) return;
    if (hostDeletingRef.current) return;
    setRenameOpen(false);
    setDeleteOpen(false);
    navigate('/panel', {
      replace: true,
      state: { roomDeletedByHost: true },
    });
  }, [realtime.salaEliminada, navigate]);

  const handleRoomRenamed = useCallback(
    (updated: Room) => {
      setRoomPatch({ id: updated.id, nombre: updated.nombre });
      updateRoom(updated);
      setRenameOpen(false);
      setLiveAnnouncement(`Nombre de sala actualizado a ${updated.nombre}`);
    },
    [updateRoom]
  );

  const handleRoomDeleted = useCallback(
    (deletedId: string) => {
      hostDeletingRef.current = true;
      removeRoom(deletedId);
      setDeleteOpen(false);
      navigate('/panel', { replace: true });
    },
    [removeRoom, navigate]
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (announceTimerRef.current !== null) {
        window.clearTimeout(announceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (stateRoom) {
      setLoading(false);
      setErrorKind('none');
      return;
    }

    if (!id) {
      setLoading(false);
      setErrorKind('not-found');
      return;
    }

    let active = true;
    setLoading(true);
    setErrorKind('none');

    void (async () => {
      try {
        const token = await resolveAuthToken(idToken);
        const loaded = await getRoomById(token, id);
        if (!active) return;
        setFetchedRoom(loaded);
      } catch (err) {
        if (!active) return;
        if (err instanceof RoomsApiError && err.status === 404) {
          setErrorKind('not-found');
        } else {
          setErrorKind('generic');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [id, idToken, reloadCount, stateRoom]);

  const handleCopyId = useCallback(async () => {
    if (!room) return;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    if (announceTimerRef.current !== null) {
      window.clearTimeout(announceTimerRef.current);
      announceTimerRef.current = null;
    }

    const copiedOk = await copyText(room.id);
    if (!copiedOk) {
      setCopied(false);
      setLiveAnnouncement('');
      setCopyError(`No pudimos copiar el ID. Cópialo a mano: ${room.id}`);
      return;
    }

    setCopyError(null);
    setCopied(true);
    setLiveAnnouncement('');
    announceTimerRef.current = window.setTimeout(() => {
      setLiveAnnouncement(`ID de ${room.nombre} copiado al portapapeles`);
    }, 20);

    copyTimerRef.current = window.setTimeout(() => {
      setCopied(false);
    }, 3000);
  }, [room]);

  if (loading) {
    return <RoomSkeleton theme={theme} />;
  }

  if (errorKind === 'generic') {
    return (
      <section
        aria-labelledby="room-error-heading"
        className={`max-w-3xl mx-auto rounded-[20px] p-6 sm:p-8 space-y-5 ${getSolidSurfaceClasses(
          theme
        )}`}
      >
        <h1 id="room-error-heading" className="sr-only">
          Error al cargar la sala
        </h1>
        <div
          role="alert"
          className={`rounded-xl p-4 text-sm font-semibold flex flex-wrap items-center justify-between gap-3 ${getErrorAlertClasses(
            theme
          )}`}
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-pretty">No pudimos cargar la sala.</span>
          </span>
          <button
            type="button"
            onClick={() => setReloadCount((prev) => prev + 1)}
            className={`${getSecondaryBtnClasses(theme)} ${
              isDark ? '!bg-[#0f172a]' : '!bg-white'
            }`}
          >
            <RotateCcw className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Reintentar</span>
          </button>
        </div>
        <div>
          <Link
            to="/panel"
            className={`${getPrimaryCtaClasses(
              theme
            )} !w-auto !min-h-[44px] !py-2.5 text-sm`}
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Volver a Inicio</span>
          </Link>
        </div>
      </section>
    );
  }

  if (errorKind === 'not-found' || !room || realtime.salaNoEncontrada) {
    return (
      <section
        aria-labelledby="room-not-found-heading"
        className={`max-w-3xl mx-auto rounded-[20px] p-6 sm:p-8 space-y-5 ${getSolidSurfaceClasses(
          theme
        )}`}
      >
        <h1 id="room-not-found-heading" className="sr-only">
          Sala no encontrada
        </h1>
        <div
          role="alert"
          className={`rounded-xl p-4 text-sm font-semibold flex items-center gap-2 ${getErrorAlertClasses(
            theme
          )}`}
        >
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="text-pretty">Esta sala no existe o fue eliminada.</span>
        </div>
        <div>
          <Link
            to="/panel"
            className={`${getPrimaryCtaClasses(
              theme
            )} !w-auto !min-h-[44px] !py-2.5 text-sm`}
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Volver a Inicio</span>
          </Link>
        </div>
      </section>
    );
  }

  const showCreatedBanner = Boolean(
    locationState?.justCreated && id && bannerDismissedForId !== id
  );
  const bgSrc = ROOM_BACKGROUNDS[room.ambiente];
  const scrimStyle = getRoomScrimStyle(room.ambiente, isDark);

  return (
    <section
      aria-labelledby="roomHeading"
      className={`relative flex-1 min-h-full rounded-[16px] md:rounded-[18px] overflow-hidden border flex flex-col ${
        isDark
          ? 'border-white/15 bg-[#0b1220]'
          : 'border-[#0f172a]/15 bg-[#f1f5f9]'
      }`}
    >
      {bgSrc && (
        <img
          src={bgSrc}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
        />
      )}

      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{ background: scrimStyle }}
      />

      <div className="relative z-10 flex-1 flex flex-col gap-3 sm:gap-4 p-4 sm:p-5">
        <div role="status" aria-live="polite" className="sr-only">
          {liveAnnouncement}
        </div>
        {/* «@ana entró a la sala» / «@ana salió de la sala» sin mover el foco (SDECG6-52) */}
        <div role="status" aria-live="polite" className="sr-only" data-testid="anuncio-sala">
          {realtime.anuncioSala}
        </div>

        {showCreatedBanner && id && (
          <StatusBanner
            message="Sala creada"
            onDismiss={() => setBannerDismissedForId(id)}
          />
        )}

        {copyError && (
          <div
            role="alert"
            className={`rounded-xl p-4 text-sm font-semibold flex items-center gap-2 ${getErrorAlertClasses(
              theme
            )}`}
          >
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="text-pretty">{copyError}</span>
          </div>
        )}

        <RoomBar
          room={room}
          roomId={id ?? room.id}
          isHost={isHost}
          copied={copied}
          onCopyId={() => void handleCopyId()}
          onRename={isHost ? () => setRenameOpen(true) : undefined}
          onDelete={isHost ? () => setDeleteOpen(true) : undefined}
          participantsOpen={participantsOpen}
          onToggleParticipants={() => setParticipantsOpen((prev) => !prev)}
          onExit={salirDeLaSala}
          onExitRequest={pantalla.compartiendo ? () => setConfirmarSalida(true) : undefined}
        />

        <ConnectionStatus realtime={realtime} theme={theme} />

        {/* En celular: pestañas «Participantes / Chat». En computador: chat a la derecha. */}
        <div role="tablist" aria-label="Secciones de la sala" className="lg:hidden grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0b1220]/80 border border-white/15">
          {(['participantes', 'chat'] as const).map((tab) => (
            <button
              key={tab}
              id={`room-tab-${tab}`}
              type="button"
              role="tab"
              aria-selected={mobileTab === tab}
              aria-controls={`room-panel-${tab}`}
              aria-label={
                tab === 'chat' && noLeidos > 0
                  ? `Chat, ${noLeidos === 1 ? '1 mensaje sin leer' : `${noLeidos} mensajes sin leer`}`
                  : undefined
              }
              onClick={() => setMobileTab(tab)}
              className={`min-h-[44px] rounded-lg text-sm font-bold inline-flex items-center justify-center gap-2 transition-[background-color,color,transform] duration-150 active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100 ${
                mobileTab === tab
                  ? 'bg-[#38bdf8] text-[#0b1220]'
                  : 'text-[#e2e8f0] hover:bg-white/10'
              }`}
            >
              <span>{tab === 'participantes' ? 'Participantes' : 'Chat'}</span>
              {tab === 'chat' && noLeidos > 0 && (
                <span
                  aria-hidden="true"
                  data-testid="badge-chat-no-leidos"
                  className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#38bdf8] text-[#0b1220] text-xs font-bold tabular-nums inline-flex items-center justify-center"
                >
                  {noLeidos > 99 ? '99+' : noLeidos}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] gap-4 min-h-0">
          <div
            id="room-panel-participantes"
            role="tabpanel"
            aria-labelledby="room-tab-participantes"
            className={`${mobileTab === 'participantes' ? 'flex' : 'hidden'} lg:flex flex-col justify-center gap-3 py-2`}
          >
            {pantalla.compartiendo ? (
              <div
                role="status"
                className="w-full max-w-[780px] mx-auto flex flex-wrap items-center gap-3 rounded-xl px-4 py-2.5 bg-[#075985] border border-[#38bdf8] text-white"
              >
                <Monitor className="w-5 h-5 shrink-0" aria-hidden="true" />
                <p className="flex-1 min-w-[180px] text-sm">
                  <strong>Estás presentando.</strong> Todos ven tu pantalla en lugar de tu cámara.
                </p>
                <button
                  type="button"
                  onClick={pantalla.detener}
                  className="min-h-[44px] px-4 rounded-xl bg-[#f8fafc] text-[#0c4a6e] text-sm font-bold"
                >
                  Dejar de presentar
                </button>
              </div>
            ) : (
              presentador && (
                <p
                  role="status"
                  className="w-full max-w-[780px] mx-auto flex items-center gap-2 rounded-xl px-4 py-2.5 bg-[#0b1220]/90 border border-[#38bdf8] text-sm text-[#f8fafc]"
                >
                  <Monitor className="w-5 h-5 shrink-0 text-[#7dd3fc]" aria-hidden="true" />
                  <strong>@{presentador.username} está presentando.</strong>
                </p>
              )
            )}
            <MemberGrid
              currentUser={user}
              anfitrionUid={isHost && user?.uid ? user.uid : room.anfitrionUid}
              participantes={realtime.participantes}
              visible={participantsOpen}
              streamPropio={envio}
              pantallaPropia={pantalla.compartiendo}
              microfonoPropio={media.estado === 'listo' ? media.microfono : false}
              camaraPropia={media.estado === 'listo' ? media.camara : false}
              streams={video.streams}
              estadosVideo={video.estados}
              silenciarDemas={silenciarDemas}
            />
            <MediaControls
              media={media}
              silenciarDemas={silenciarDemas}
              onAlternarSilenciarDemas={() => setSilenciarDemas((v) => !v)}
              pantalla={pantalla}
            />
          </div>

          <div
            id="room-panel-chat"
            role="tabpanel"
            aria-labelledby="room-tab-chat"
            className={`${mobileTab === 'chat' ? 'flex' : 'hidden'} lg:flex flex-col h-[65dvh] min-h-[380px] lg:min-h-[420px] lg:h-[min(70dvh,640px)]`}
          >
            <RoomChat
              mensajes={realtime.mensajes}
              miUid={user?.uid}
              estado={realtime.estado}
              historial={realtime.historial}
              anuncio={realtime.anuncioChat}
              hayMas={realtime.hayMas}
              cargandoAnteriores={realtime.cargandoAnteriores}
              visible={chatVisible}
              onCargarAnteriores={realtime.cargarAnteriores}
              onEnviar={realtime.enviar}
              onReintentarHistorial={realtime.reintentarHistorial}
            />
          </div>
        </div>
      </div>

      <AppDialog
        open={confirmarSalida}
        title="¿Salir de la sala?"
        role="alertdialog"
        onClose={() => setConfirmarSalida(false)}
        maxWidthClass="max-w-md"
      >
        <p className="text-sm">
          Estás presentando. Al salir dejas de compartir tu pantalla y se apagan tu cámara y tu micrófono.
        </p>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmarSalida(false)}
            className="min-h-[44px] px-4 rounded-xl border border-[#cbd5e1] text-sm font-bold"
          >
            Seguir en la sala
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirmarSalida(false);
              salirDeLaSala();
              navigate('/panel');
            }}
            className="min-h-[44px] px-4 rounded-xl bg-[#991b1b] text-white text-sm font-bold"
          >
            Salir
          </button>
        </div>
      </AppDialog>

      {isHost && (
        <>
          <RenameRoomDialog
            open={renameOpen}
            room={room}
            onClose={() => setRenameOpen(false)}
            onRenamed={handleRoomRenamed}
          />
          <DeleteRoomDialog
            open={deleteOpen}
            room={room}
            onClose={() => setDeleteOpen(false)}
            onDeleted={handleRoomDeleted}
            onConfirmingChange={(confirming) => {
              hostDeletingRef.current = confirming;
            }}
          />
        </>
      )}
    </section>
  );
}
