// Synthesized effects, no audio files. Silent until the player unmutes.
let audio: AudioContext | undefined
let muted = true

/** Returns whether sound is now on. Must be called from a click. */
export function toggleSound(): boolean {
  muted = !muted
  if (!muted) {
    try {
      audio ??= new AudioContext()
      void audio.resume()
    } catch {
      muted = true // no audio on this device
    }
  }
  return !muted
}

function tone(
  from: number,
  to: number,
  seconds: number,
  type: OscillatorType,
  delay = 0,
): void {
  if (muted || !audio) return
  const start = audio.currentTime + delay
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, start)
  osc.frequency.exponentialRampToValueAtTime(to, start + seconds)
  gain.gain.setValueAtTime(0.12, start)
  gain.gain.exponentialRampToValueAtTime(0.001, start + seconds)
  osc.connect(gain).connect(audio.destination)
  osc.start(start)
  osc.stop(start + seconds)
}

const STREAK_NOTES = [523.25, 659.25, 783.99, 1046.5] // C E G high C

export const sound = {
  pop: () => tone(320, 480, 0.07, 'sine'),
  gold: (streak: number) => {
    const note = STREAK_NOTES[Math.min(streak, 4) - 1] ?? 523.25
    tone(note, note, 0.25, 'triangle')
    tone(note * 2, note * 2, 0.15, 'sine', 0.05)
  },
  laser: () => tone(900, 80, 0.35, 'sawtooth'),
  unlock: () => {
    for (const [i, note] of STREAK_NOTES.entries()) {
      tone(note, note, 0.2, 'square', i * 0.09)
    }
  },
}
