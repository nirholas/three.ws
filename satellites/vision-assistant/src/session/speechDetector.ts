/**
 * Finds where speech starts and ends in a stream of loudness readings, against a noise floor it
 * learns from the room. The microphone reports a reading for every chunk of audio; the detector
 * says when a question begins and when the person has stopped talking.
 */

export interface DetectorTiming {
  /** Loud this long, without a break, before it counts as speech. */
  startMs: number;
  /** Quiet this long after speech before the question is over. */
  endMs: number;
  /** The longest one question may run; it ends here even if the talking goes on. */
  maxMs: number;
}

export const DEFAULT_TIMING: DetectorTiming = { startMs: 120, endMs: 850, maxMs: 30_000 };

/** The quietest a voice may be and still count, after the browser's gain control. */
const minimumThreshold = 0.012;
/** Speech is this many times louder than the room. */
const overFloor = 3;

export type DetectorEvent = 'start' | 'end' | null;

export class SpeechDetector {
  private floor = minimumThreshold / overFloor;
  private loudMs = 0;
  private quietMs = 0;
  private spokenMs = 0;
  private speaking = false;
  private readonly timing: DetectorTiming;

  constructor(timing: DetectorTiming = DEFAULT_TIMING) {
    this.timing = timing;
  }

  /** True between a `start` and its `end`. */
  get inSpeech(): boolean {
    return this.speaking;
  }

  /** How long the current speech has run, in milliseconds. */
  get speechMs(): number {
    return this.spokenMs;
  }

  threshold(): number {
    return Math.max(minimumThreshold, this.floor * overFloor);
  }

  /** Takes the loudness of the next `durationMs` of audio; says when speech starts or ends. */
  feed(level: number, durationMs: number): DetectorEvent {
    const loud = level >= this.threshold();
    if (!this.speaking) {
      // The floor follows the room only while nobody speaks: slowly up, quickly down.
      const rate = level > this.floor ? 0.02 : 0.2;
      this.floor += (level - this.floor) * rate;
      this.loudMs = loud ? this.loudMs + durationMs : 0;
      if (this.loudMs >= this.timing.startMs) {
        this.speaking = true;
        this.quietMs = 0;
        this.spokenMs = this.loudMs;
        return 'start';
      }
      return null;
    }
    this.spokenMs += durationMs;
    this.quietMs = loud ? 0 : this.quietMs + durationMs;
    if (this.quietMs >= this.timing.endMs || this.spokenMs >= this.timing.maxMs) {
      this.reset();
      return 'end';
    }
    return null;
  }

  /** Forgets the speech in progress; the learned floor stays. */
  reset(): void {
    this.speaking = false;
    this.loudMs = 0;
    this.quietMs = 0;
    this.spokenMs = 0;
  }
}
