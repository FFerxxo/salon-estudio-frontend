import { useEffect, useRef } from 'react';
import { Loader2, MicOff, UserPlus, VideoOff } from 'lucide-react';
import { type EstadoPar } from '../hooks/useWebRtcMesh';
import { type StudentProfile } from '../services/authApi';
import { type Participante } from '../services/realtime';
import { resolveAvatarEmoji } from './AvatarPicker';

export interface MemberGridProps {
  currentUser: StudentProfile | null;
  /** UID del anfitrión de la sala, para marcar su cuadro. */
  anfitrionUid?: string;
  /** Participantes reales que envía el servidor (`sala:participantes`). */
  participantes?: Participante[];
  visible?: boolean;
  /** Tu cámara y micrófono (US-12). */
  streamPropio?: MediaStream | null;
  microfonoPropio?: boolean;
  camaraPropia?: boolean;
  /** Estás compartiendo tu pantalla (US-14). */
  pantallaPropia?: boolean;
  /** Video y audio de los demás, por socketId. */
  streams?: Record<string, MediaStream>;
  estadosVideo?: Record<string, EstadoPar>;
  /** Silencia el audio de los demás (S4-C09). */
  silenciarDemas?: boolean;
}

interface Ficha {
  clave: string;
  socketId: string | null;
  uid: string;
  username: string;
  avatar: string | null | undefined;
  avatarUrl: string | null | undefined;
  inicial: string;
  esYo: boolean;
  microfono: boolean;
  camara: boolean;
  pantalla: boolean;
}

function Avatar({ ficha }: { ficha: Ficha }) {
  const emoji = resolveAvatarEmoji(ficha.avatar ?? ficha.avatarUrl ?? undefined);

  if (!emoji && ficha.avatarUrl?.startsWith('https://')) {
    return (
      <img
        src={ficha.avatarUrl}
        alt=""
        className="size-[72px] rounded-full object-cover outline outline-1 -outline-offset-1 outline-white/15 shadow-[0_8px_20px_rgba(2,6,23,0.4)]"
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`size-[72px] rounded-full border-2 border-white/25 text-[34px] font-bold text-white inline-flex items-center justify-center shadow-[0_8px_20px_rgba(2,6,23,0.4)] select-none ${
        ficha.esYo ? 'bg-[#0f766e]' : 'bg-[#334155]'
      }`}
    >
      {emoji ?? ficha.inicial}
    </span>
  );
}

/** Une los participantes del servidor con el usuario actual: uno por persona y el propio primero. */
export function armarFichas(
  currentUser: StudentProfile | null,
  participantes: Participante[]
): Ficha[] {
  const miUid = currentUser?.uid ?? '';
  const propia: Ficha = {
    clave: `yo-${miUid || 'local'}`,
    socketId: null,
    uid: miUid,
    username: currentUser?.username || 'estudiante',
    avatar: currentUser?.avatar,
    avatarUrl: currentUser?.avatarUrl,
    inicial: (currentUser?.nombres || currentUser?.username || 'E').trim().charAt(0).toUpperCase(),
    esYo: true,
    microfono: false,
    camara: false,
    pantalla: false,
  };

  const vistos = new Set<string>([miUid]);
  const otras: Ficha[] = [];
  for (const p of participantes) {
    if (p.uid === miUid) {
      propia.microfono = p.microfono;
      propia.camara = p.camara;
      propia.pantalla = Boolean(p.pantalla);
      continue;
    }
    if (vistos.has(p.uid)) continue;
    vistos.add(p.uid);
    otras.push({
      clave: p.socketId,
      socketId: p.socketId,
      uid: p.uid,
      username: p.username,
      avatar: null,
      avatarUrl: p.avatarUrl,
      inicial: (p.username || '?').charAt(0).toUpperCase(),
      esYo: false,
      microfono: p.microfono,
      camara: p.camara,
      pantalla: Boolean(p.pantalla),
    });
  }
  return [propia, ...otras];
}

/** Video (y audio) de una persona. Se oculta cuando la cámara está apagada, pero el audio sigue. */
/** Nombre que lee el lector de pantalla, p. ej. «Video de @ana, micrófono apagado». */
export function nombreDelVideo(nombre: string, propio: boolean, microfono: boolean, pantalla = false): string {
  const estado = microfono ? 'micrófono encendido' : 'micrófono apagado';
  if (pantalla) return propio ? `Tu pantalla compartida, ${estado}` : `Pantalla de @${nombre}, ${estado}`;
  return propio ? `Tu video, ${estado}` : `Video de @${nombre}, ${estado}`;
}

function VideoDe({
  stream,
  propio,
  verVideo,
  nombre,
  microfono,
  silenciado,
  pantalla,
}: {
  stream: MediaStream;
  propio: boolean;
  verVideo: boolean;
  nombre: string;
  microfono: boolean;
  silenciado: boolean;
  pantalla: boolean;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    void el.play?.()?.catch?.(() => undefined);
  }, [stream]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={propio || silenciado}
      aria-label={nombreDelVideo(nombre, propio, microfono, pantalla)}
      hidden={!verVideo}
      className={`absolute inset-0 w-full h-full bg-black ${
        pantalla ? 'object-contain' : `object-cover ${propio ? '-scale-x-100' : ''}`
      }`}
    />
  );
}

/** Cuadrícula de participantes reales de la sala (SDECG6-52) con su video (US-09, US-12). */
export function MemberGrid({
  currentUser,
  anfitrionUid,
  participantes = [],
  visible = true,
  streamPropio = null,
  microfonoPropio,
  camaraPropia,
  pantallaPropia,
  streams = {},
  estadosVideo = {},
  silenciarDemas = false,
}: MemberGridProps) {
  if (!visible) {
    return null;
  }

  const fichas = armarFichas(currentUser, participantes);
  if (microfonoPropio !== undefined) fichas[0].microfono = microfonoPropio;
  if (camaraPropia !== undefined) fichas[0].camara = camaraPropia;
  if (pantallaPropia !== undefined) fichas[0].pantalla = pantallaPropia;
  // Quien presenta va primero y ocupa todo el ancho (US-14); los demás quedan debajo.
  const presentaIdx = fichas.findIndex((f) => f.pantalla);
  if (presentaIdx > 0) fichas.unshift(...fichas.splice(presentaIdx, 1));
  const solo = fichas.length === 1;
  const columnas =
    fichas.length >= 5 ? 'sm:grid-cols-2 lg:grid-cols-3' : solo ? '' : 'sm:grid-cols-2';

  return (
    <div id="roomMemberGrid" className="w-full max-w-[780px] mx-auto space-y-3">
      <ul
        aria-label="Participantes de la sala"
        className={`grid grid-cols-1 ${columnas} gap-3 list-none p-0 m-0 ${
          solo ? 'max-w-[420px] mx-auto' : ''
        }`}
      >
        {fichas.map((ficha) => {
          const esAnfitrion = Boolean(anfitrionUid && ficha.uid === anfitrionUid);
          const stream = ficha.esYo ? streamPropio : ficha.socketId ? streams[ficha.socketId] : undefined;
          const hayVideo = Boolean(stream && stream.getVideoTracks().length > 0);
          const verVideo = (ficha.camara || ficha.pantalla) && hayVideo;
          const ancho = ficha.pantalla && !solo ? 'col-span-full' : '';
          const estadoVideo = ficha.socketId ? estadosVideo[ficha.socketId] : undefined;
          return (
            <li
              key={ficha.clave}
              aria-label={ficha.esYo ? 'Tu cuadro en la sala' : `@${ficha.username}`}
              className={`${ancho} relative aspect-video rounded-2xl overflow-hidden flex flex-col items-center justify-center p-4 bg-[#0b1220]/90 border-[1.5px] shadow-[0_14px_32px_rgba(2,6,23,0.45)] ${
                ficha.esYo ? 'border-[#7dd3fc]' : 'border-white/25'
              }`}
            >
              {stream && (
                <VideoDe
                  stream={stream}
                  propio={ficha.esYo}
                  verVideo={verVideo}
                  nombre={ficha.username}
                  microfono={ficha.microfono}
                  silenciado={silenciarDemas}
                  pantalla={ficha.pantalla}
                />
              )}
              {!verVideo && <Avatar ficha={ficha} />}
              {!ficha.esYo && estadoVideo === 'conectando' && ficha.camara && !hayVideo && (
                <span className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0] px-2.5 py-1 rounded-full bg-[#0b1220]/80">
                  <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  Conectando video…
                </span>
              )}
              {!ficha.esYo && estadoVideo === 'fallo' && (
                <span className="mt-3 text-xs font-semibold text-[#fecaca] px-2.5 py-1 rounded-full bg-[#450a0a]/85">
                  No se pudo conectar el video
                </span>
              )}

              <div className="absolute inset-x-2.5 bottom-2.5 px-3 py-1.5 rounded-[10px] bg-[#080d18]/90 border border-white/20 flex items-center justify-between gap-2 text-[13px] text-[#f8fafc]">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span className="font-mono font-semibold truncate">@{ficha.username}</span>
                  {ficha.pantalla && (
                    <span className="px-2 py-0.5 rounded-full bg-[#0369a1] text-white text-[11px] font-bold shrink-0">
                      Presentando
                    </span>
                  )}
                  {ficha.esYo && (
                    <span className="px-2 py-0.5 rounded-full bg-[#38bdf8]/20 text-[#bae6fd] ring-1 ring-[#38bdf8]/35 text-[11px] font-bold shrink-0">
                      Tú
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {esAnfitrion && (
                    <span className="text-xs font-semibold text-[#cbd5e1]">Anfitrión</span>
                  )}
                  {!ficha.microfono && (
                    <MicOff className="w-3.5 h-3.5 text-[#fca5a5]" aria-label="Micrófono apagado" role="img" />
                  )}
                  {!ficha.camara && (
                    <VideoOff className="w-3.5 h-3.5 text-[#fca5a5]" aria-label="Cámara apagada" role="img" />
                  )}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      {solo && (
        <p className="text-sm font-medium text-center text-[#f8fafc] flex items-center justify-center gap-2 w-full max-w-[420px] mx-auto rounded-xl px-3 py-2 bg-[#0b1220]/80 border border-white/20">
          <UserPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>Eres el único en la sala por ahora. Comparte el ID para invitar a alguien.</span>
        </p>
      )}
    </div>
  );
}
