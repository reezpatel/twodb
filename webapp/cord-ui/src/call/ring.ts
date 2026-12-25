/** Ringing and waiting, made here, so there is no sound file. Browsers allow it only after something was pressed on the page. */
export function ring(kind: "in" | "out"): () => void {
  let audio: AudioContext | undefined;
  try {
    audio = new AudioContext();
  } catch {
    return () => {};
  }
  const tone = (at: number, hertz: number, seconds: number) => {
    const [o, g] = [audio!.createOscillator(), audio!.createGain()];
    o.frequency.value = hertz;
    o.connect(g).connect(audio!.destination);
    const loud = kind === "in" ? 0.16 : 0.05;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(loud, at + 0.02);
    g.gain.setValueAtTime(loud, at + seconds - 0.05);
    g.gain.linearRampToValueAtTime(0, at + seconds);
    o.start(at);
    o.stop(at + seconds);
  };
  const once = () => {
    const now = audio!.currentTime + 0.05;
    if (kind === "in") [660, 880, 660, 880].forEach((h, i) => tone(now + i * 0.22, h, 0.2));
    else tone(now, 425, 1);
  };
  once();
  const timer = setInterval(once, kind === "in" ? 2400 : 4000);
  if (kind === "in") navigator.vibrate?.([400, 200, 400]);
  return () => {
    clearInterval(timer);
    void audio?.close().catch(() => {});
  };
}
