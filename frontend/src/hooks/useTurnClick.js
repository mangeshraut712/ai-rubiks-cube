import { useCallback, useEffect, useRef } from "react";

// A brief, damped burst of noise for the mechanical click of a face turn.
function makeClick(context) {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.02), context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = (Math.random() - 0.5) * 0.22 * (1 - i / samples.length) ** 4;
  }
  return buffer;
}

export function useTurnClick(enabled) {
  const player = useRef(null);

  useEffect(() => () => {
    const current = player.current;
    player.current = null;
    if (current) current.context.close().catch(() => {});
  }, [enabled]);

  return useCallback(() => {
    if (!enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !Audio.prototype.createBuffer) return;
    try {
      if (!player.current) {
        const context = new Audio();
        player.current = { context };
        player.current.buffer = makeClick(context);
      }
      const { context, buffer } = player.current;
      if (!buffer) return;
      if (context.state === "suspended") context.resume().catch(() => {});
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start();
    } catch {
      // A device can deny audio even when Web Audio is available.
    }
  }, [enabled]);
}
