import { useId } from 'react';
import { Loader2, Mic, MicOff, Monitor, MonitorOff, RotateCcw, Video, VideoOff, Volume2, VolumeX } from 'lucide-react';
import { type UseLocalMediaResult } from '../hooks/useLocalMedia';
import { type UseScreenShareResult } from '../hooks/useScreenShare';

/** Pasos para volver a permitir cámara y micrófono, según lo que pasó (US-12, permiso denegado). */
const AVISOS: Partial<Record<UseLocalMediaResult['estado'], { titulo: string; pasos: string[] }>> = {
  denegado: {
    titulo: 'No tenemos permiso para usar tu cámara y micrófono.',
    pasos: [
      'Haz clic en el candado o en el ícono de cámara, a la izquierda de la dirección de la página.',
      'En Cámara y Micrófono elige «Permitir».',
      'Pulsa «Intentar de nuevo». Mientras tanto puedes seguir en la sala usando el chat.',
    ],
  },
  'sin-dispositivo': {
    titulo: 'No encontramos cámara ni micrófono en este dispositivo.',
    pasos: ['Conecta uno y pulsa «Intentar de nuevo». Mientras tanto puedes usar el chat.'],
  },
  'no-soportado': {
    titulo: 'Este navegador no permite usar cámara y micrófono aquí.',
    pasos: ['Abre la sala en Chrome, Edge, Firefox o Safari actualizados. Puedes seguir usando el chat.'],
  },
  error: {
    titulo: 'No pudimos encender tu cámara o micrófono.',
    pasos: [
      'Revisa que otra aplicación (como Zoom o Meet) no los esté usando y pulsa «Intentar de nuevo».',
      'Mientras tanto puedes seguir en la sala usando el chat.',
    ],
  },
};

export interface MediaControlsProps {
  media: UseLocalMediaResult;
  /** Audio de los demás silenciado (S4-C09). Funciona aunque no haya permiso de cámara. */
  silenciarDemas?: boolean;
  onAlternarSilenciarDemas?: () => void;
  /** Compartir pantalla (US-14). */
  pantalla?: UseScreenShareResult;
}

/** Botones de micrófono y cámara, y aviso cuando no hay permiso (US-12). */
export function MediaControls({
  media,
  silenciarDemas = false,
  onAlternarSilenciarDemas,
  pantalla,
}: MediaControlsProps) {
  const aviso = AVISOS[media.estado];
  const idSinSoporte = useId();
  const listo = media.estado === 'listo';

  const base =
    'min-h-[44px] px-4 rounded-xl border text-sm font-bold inline-flex items-center gap-2 active:scale-[0.96] transition-[transform,background-color] duration-150 motion-reduce:transition-none motion-reduce:active:scale-100 disabled:opacity-50 disabled:cursor-not-allowed';
  const encendido = 'border-white/25 bg-[#1e293b]/90 text-[#f8fafc] hover:bg-[#334155]';
  const presentando = 'border-[#38bdf8] bg-[#075985] text-white hover:bg-[#0c4a6e]';
  const apagado = 'border-[#fca5a5] bg-[#7f1d1d]/85 text-[#fef2f2] hover:bg-[#991b1b]';
  // Mismo ancho prendido y apagado: el texto cambia («Micrófono» / «Micrófono apagado»)
  // y sin esto los botones se corrían bajo el puntero. En celular se deja libre para que quepan.
  const anchoFijo = 'sm:min-w-[11.75rem] justify-center';

  return (
    <div className="w-full max-w-[780px] mx-auto space-y-3">
      {aviso && (
        <div
          role="status"
          aria-live="polite"
          data-testid="aviso-media"
          className="rounded-xl p-4 text-sm bg-[#0b1220]/90 border border-[#fca5a5]/60 text-[#f8fafc] space-y-2"
        >
          <p className="font-bold flex items-center gap-2">
            <VideoOff className="w-4 h-4 shrink-0 text-[#fca5a5]" aria-hidden="true" />
            {aviso.titulo}
          </p>
          <ol className="list-decimal pl-5 space-y-1 text-[#e2e8f0]">
            {aviso.pasos.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ol>
          {media.estado !== 'no-soportado' && (
            <button type="button" onClick={() => void media.pedir()} className={`${base} ${encendido} mt-1`}>
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              Intentar de nuevo
            </button>
          )}
        </div>
      )}

      {pantalla?.estado === 'error' && (
        <div
          role="alert"
          data-testid="aviso-pantalla"
          className="rounded-xl p-4 text-sm bg-[#0b1220]/90 border border-[#fca5a5]/60 text-[#f8fafc] flex flex-wrap items-start gap-3"
        >
          <div className="flex-1 min-w-[200px] space-y-1">
            <p className="font-bold text-[#fecaca]">No pudimos compartir tu pantalla.</p>
            <p className="text-[#e2e8f0]">
              Tu sistema no dio permiso para grabar la pantalla. Actívalo en la configuración del sistema y vuelve
              a pulsar «Compartir pantalla». La llamada sigue igual.
            </p>
          </div>
          <button type="button" onClick={pantalla.cerrarError} className={`${base} ${encendido}`}>
            Entendido
          </button>
        </div>
      )}

      <div
        role="group"
        aria-label="Controles de micrófono, cámara, pantalla y sonido"
        className="flex flex-wrap items-center justify-center gap-2"
      >
        {media.estado === 'pidiendo' && (
          <p
            role="status"
            className="text-sm font-semibold text-[#f8fafc] inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0b1220]/85"
          >
            <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            Esperando permiso de cámara y micrófono…
          </p>
        )}
        {listo && (
          <>
            <button
              type="button"
              onClick={media.alternarMicrofono}
              disabled={!media.tieneMicrofono}
              aria-pressed={media.microfono}
              className={`${base} ${anchoFijo} ${media.microfono ? encendido : apagado}`}
            >
              {media.microfono ? (
                <Mic className="w-4 h-4" aria-hidden="true" />
              ) : (
                <MicOff className="w-4 h-4" aria-hidden="true" />
              )}
              {media.microfono ? 'Micrófono' : 'Micrófono apagado'}
            </button>
            <button
              type="button"
              onClick={media.alternarCamara}
              disabled={!media.tieneCamara}
              aria-pressed={media.camara}
              className={`${base} ${anchoFijo} ${media.camara ? encendido : apagado}`}
            >
              {media.camara ? (
                <Video className="w-4 h-4" aria-hidden="true" />
              ) : (
                <VideoOff className="w-4 h-4" aria-hidden="true" />
              )}
              {media.camara ? 'Cámara' : 'Cámara apagada'}
            </button>
          </>
        )}
        {pantalla && (
          <button
            type="button"
            onClick={() => (pantalla.compartiendo ? pantalla.detener() : void pantalla.iniciar())}
            disabled={!pantalla.soportado || pantalla.estado === 'eligiendo'}
            aria-pressed={pantalla.compartiendo}
            aria-describedby={pantalla.soportado ? undefined : idSinSoporte}
            className={`${base} ${anchoFijo} ${pantalla.compartiendo ? presentando : encendido}`}
          >
            {pantalla.compartiendo ? (
              <MonitorOff className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Monitor className="w-4 h-4" aria-hidden="true" />
            )}
            {pantalla.compartiendo
              ? 'Dejar de presentar'
              : pantalla.estado === 'eligiendo'
                ? 'Eligiendo pantalla…'
                : 'Compartir pantalla'}
          </button>
        )}
        {onAlternarSilenciarDemas && (
          <button
            type="button"
            onClick={onAlternarSilenciarDemas}
            aria-pressed={silenciarDemas}
            className={`${base} ${silenciarDemas ? apagado : encendido}`}
          >
            {silenciarDemas ? (
              <VolumeX className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Volume2 className="w-4 h-4" aria-hidden="true" />
            )}
            Silenciar a los demás
          </button>
        )}
      </div>
      {pantalla && !pantalla.soportado && (
        <p
          id={idSinSoporte}
          className="text-[13px] text-center text-[#e2e8f0] rounded-xl px-3 py-2 bg-[#0b1220]/80 border border-white/20"
        >
          Este navegador no permite compartir la pantalla (pasa en el celular). Para presentar, entra a la sala desde un
          computador.
        </p>
      )}
    </div>
  );
}
