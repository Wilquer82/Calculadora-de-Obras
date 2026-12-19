import { useEffect, useRef, useState } from 'react';
import { health } from './api.js';

// Tela de loading de boot: aguarda o backend responder no /api/health
// antes de liberar o app. No Render gratuito o backend dorme sem uso e
// leva até ~1 minuto para acordar; sem esta tela o usuário via erro de
// conexão ou tela quebrada. Se o backend já estiver acordado, o health
// responde na hora e a tela some sem atraso artificial.

const POLL_INTERVAL_MS = 2500; // espera entre tentativas
const ATTEMPT_TIMEOUT_MS = 8000; // teto de cada tentativa individual
const GIVE_UP_MS = 90000; // teto total antes de oferecer saída manual

function messageFor(elapsedMs) {
  if (elapsedMs >= 30000) return 'Quase lá, o servidor está terminando de acordar…';
  if (elapsedMs >= 4000) return 'Acordando o servidor, pode levar até um minuto…';
  return 'Carregando…';
}

export default function BootGate({ children }) {
  const [status, setStatus] = useState('waiting'); // waiting | ready | timeout
  const [elapsedMs, setElapsedMs] = useState(0);
  const [round, setRound] = useState(0); // incrementa para "tentar de novo"
  const startedAtRef = useRef(Date.now());

  useEffect(() => {
    let cancelled = false;
    let timer = null;
    startedAtRef.current = Date.now();
    setElapsedMs(0);

    const tick = setInterval(() => {
      if (!cancelled) setElapsedMs(Date.now() - startedAtRef.current);
    }, 500);

    async function attempt() {
      try {
        await health(ATTEMPT_TIMEOUT_MS);
        if (!cancelled) setStatus('ready');
        return;
      } catch {
        // Backend dormindo ou inacessível: tenta de novo até o teto.
      }
      if (cancelled) return;
      if (Date.now() - startedAtRef.current >= GIVE_UP_MS) {
        setStatus('timeout');
        return;
      }
      timer = setTimeout(attempt, POLL_INTERVAL_MS);
    }

    attempt();
    return () => {
      cancelled = true;
      clearInterval(tick);
      if (timer) clearTimeout(timer);
    };
  }, [round]);

  if (status === 'ready') return children;

  return (
    <div className="boot-screen">
      <div className="boot-card">
        <h1>Calculadora de Obra</h1>
        <p className="boot-subtitle">
          Quantitativos, obras e orçamentos para compartilhar no WhatsApp.
        </p>
        {status === 'waiting' ? (
          <div role="status" aria-live="polite">
            <div className="boot-spinner" aria-hidden="true" />
            <p className="boot-message">{messageFor(elapsedMs)}</p>
          </div>
        ) : (
          <div role="alert">
            <p className="boot-message">
              O servidor está demorando mais que o normal para responder.
              Verifique sua conexão e tente de novo.
            </p>
            <div className="boot-actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setStatus('waiting');
                  setRound((r) => r + 1);
                }}
              >
                Tentar de novo
              </button>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setStatus('ready')}
              >
                Continuar mesmo assim
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
